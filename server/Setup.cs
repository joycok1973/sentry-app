using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;

/// <summary>Command line: create the database, manage users and associations.</summary>
public static class Setup
{
    public const string Usage = """
        setup --server <name> [--admin <sqlLogin>] [--database AKAOA]
              Creates the database and its first user. With --admin you are asked for that
              login's password (it is not saved) and a limited login is created for the app.
              Without --admin your Windows login is used.
        setup --from-settings
              Uses the connection in appsettings.Local.json as it is, and leaves that file unchanged.
        platform-init <CODE> "<name>" <database>   Creates the platform database and lists an existing one as an association.
        add-superadmin <name>                      A platform administrator, who adds associations in the app.
        add-user <CODE> <name> <admin|write|read>  Creates a user of one association, or resets the password.
        backup <CODE> <file.bak>                   Saves a SQL Server backup of one association's database here.
        years <CODE>                               Lists the financial years of one association.
        history <CODE>                             Summarises the change history of one association.
        """;

    public static async Task Run(string[] args, string root, Func<string> connection, Tenants tenants)
    {
        if (args[0] == "add-user" && args.Length == 4 && args[3] is "admin" or "write" or "read")
        {
            var tenant = await tenants.Find(args[1]) ?? throw new InvalidOperationException($"No active association with code {args[1]}");
            await using var db = await tenants.Open(tenant);
            await Auth.SaveUser(db, args[2], Secret($"New password for {args[2]} ({tenant.Code}): "), args[3]);
            Console.WriteLine($"User {args[2]} saved in {tenant.Code} ({args[3]}).");
            return;
        }
        if (args[0] == "backup" && args.Length == 3)
        {
            var tenant = await tenants.Find(args[1]) ?? throw new InvalidOperationException($"No active association with code {args[1]}");
            await using var db = await tenants.Open(tenant);
            File.Move(await SqlBackup.Take(db), Path.GetFullPath(args[2]));
            Console.WriteLine($"Saved {args[2]} ({new FileInfo(args[2]).Length:N0} bytes).");
            return;
        }
        if (args[0] == "years" && args.Length == 2)
        {
            var tenant = await tenants.Find(args[1]) ?? throw new InvalidOperationException($"No active association with code {args[1]}");
            await using var db = await tenants.Open(tenant);
            foreach (var year in await Years.List(db)) Console.WriteLine(JsonSerializer.Serialize(year));
            return;
        }
        if (args[0] == "history" && args.Length == 2)
        {
            var tenant = await tenants.Find(args[1]) ?? throw new InvalidOperationException($"No active association with code {args[1]}");
            await using var db = await tenants.Open(tenant);
            await using (var cmd = Sql.Command(db, null, "SELECT Area,[Action],COUNT(*) FROM [vHistory] GROUP BY Area,[Action] ORDER BY Area,[Action]"))
            await using (var r = await cmd.ExecuteReaderAsync())
                while (await r.ReadAsync()) Console.WriteLine($"{r.GetString(0),-20}{r.GetString(1),-10}{r.GetInt32(2),6}");
            Console.WriteLine($"Newest page: {(await History.List(db, 1, null, null, null, true)).Count} saves; search for 'flat': {(await History.List(db, 1, null, null, "flat", true)).Count}");
            await History.Filters(db, true);
            return;
        }
        if (args[0] == "platform-init" && args.Length == 4)
        {
            await tenants.Init();
            if ((await tenants.List()).All(t => !t.Code.Equals(args[1], StringComparison.OrdinalIgnoreCase)))
                await tenants.Register(args[1], args[2], args[3]);
            foreach (var t in await tenants.List()) Console.WriteLine($"{t.Code}: {t.Name} -> database {t.Database}");
            return;
        }
        if (args[0] == "add-superadmin" && args.Length == 2)
        {
            await using var db = await tenants.OpenPlatform();
            await Auth.SaveUser(db, args[1], Secret($"New password for platform administrator {args[1]}: "), "admin");
            Console.WriteLine($"Platform administrator {args[1]} saved.");
            return;
        }
        var fromSettings = args.Contains("--from-settings");
        var server = Opt(args, "--server");
        if (args[0] != "setup" || (server == null) != fromSettings) { Console.WriteLine(Usage); Environment.ExitCode = 1; return; }

        var admin = Opt(args, "--admin");
        SqlConnectionStringBuilder builder;
        string database;
        if (fromSettings)
        {
            // the parser's own message can quote part of the string, password included, so it is replaced
            try { builder = new SqlConnectionStringBuilder(connection()); }
            catch (ArgumentException) { throw new InvalidOperationException("The connection string in appsettings.Local.json is not valid. Put a password containing ; in quotes."); }
            if (builder.ConnectionString.Contains("YOUR_")) throw new InvalidOperationException("Fill in the YOUR_... values in appsettings.Local.json first.");
            server = builder.DataSource;
            database = builder.InitialCatalog;
            builder.InitialCatalog = "master";
        }
        else
        {
            database = Opt(args, "--database") ?? "AKAOA";
            builder = new SqlConnectionStringBuilder { DataSource = server, InitialCatalog = "master", Encrypt = false, TrustServerCertificate = true };
            if (admin == null) builder.IntegratedSecurity = true;
            else { builder.UserID = admin; builder.Password = Secret($"Password for {admin} on {server}: "); }
        }
        if (!System.Text.RegularExpressions.Regex.IsMatch(database, "^[A-Za-z0-9_]+$")) throw new ArgumentException("Use letters, digits and _ in the database name");

        await using (var master = await Sql.Open(builder.ConnectionString))
        {
            Console.WriteLine($"Connected to {server}, SQL Server {master.ServerVersion}.");
            if (await Sql.Scalar(master, null, "SELECT DB_ID(@d)", ("@d", database)) == null)
            {
                await Sql.Run(master, null, $"CREATE DATABASE [{database}]");
                Console.WriteLine($"Database {database} created.");
            }
        }
        builder.InitialCatalog = database;
        await using (var db = await Sql.Open(builder.ConnectionString))
        {
            if (await Sql.Scalar(db, null, "SELECT OBJECT_ID('Document')") == null)
            {
                await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
                await Sql.Run(db, tx, await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "schema.sql")));
                await tx.CommitAsync();
                Console.WriteLine("Tables created.");
            }

            var app = new SqlConnectionStringBuilder(builder.ConnectionString);
            if (admin != null)
            {
                const string login = "akao_app";
                var password = "Aa1!" + Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
                var exists = await Sql.Scalar(db, null, "SELECT SUSER_ID(@l)", ("@l", login)) != null;
                await Sql.Run(db, null, $"{(exists ? "ALTER" : "CREATE")} LOGIN [{login}] WITH PASSWORD = N'{password}'");
                await Sql.Run(db, null, $"IF USER_ID('{login}') IS NULL CREATE USER [{login}] FOR LOGIN [{login}]");
                // read and write; later table additions; .bak downloads
                foreach (var role in new[] { "db_datareader", "db_datawriter", "db_ddladmin", "db_backupoperator" })
                    await Sql.Run(db, null, $"EXEC sp_addrolemember '{role}', '{login}'");
                // server rights: a database for each new association, and reading a backup file back
                await using var rights = await Sql.Open(new SqlConnectionStringBuilder(builder.ConnectionString) { InitialCatalog = "master" }.ConnectionString);
                await Sql.Run(rights, null, $"EXEC sp_addsrvrolemember '{login}', 'dbcreator'; GRANT ADMINISTER BULK OPERATIONS TO [{login}]");
                app.UserID = login; app.Password = password;
            }
            if (!fromSettings)
            {
                var settings = Path.Combine(root, "appsettings.Local.json");
                await File.WriteAllTextAsync(settings, JsonSerializer.Serialize(new { ConnectionStrings = new { Accounts = app.ConnectionString } }, new JsonSerializerOptions { WriteIndented = true }));
                Console.WriteLine($"Connection saved to {settings}");
            }

            if ((int)(await Sql.Scalar(db, null, "SELECT COUNT(*) FROM [AppUser]"))! == 0)
            {
                Console.Write("Name for the first (admin) user: ");
                var name = Console.ReadLine()?.Trim();
                if (!string.IsNullOrEmpty(name)) { await Auth.SaveUser(db, name, Secret($"New password for {name}: "), "admin"); Console.WriteLine($"User {name} created."); }
            }
        }
    }

    private static string? Opt(string[] args, string name)
    {
        var i = Array.IndexOf(args, name);
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }

    private static string Secret(string prompt)
    {
        Console.Write(prompt);
        if (Console.IsInputRedirected) return Console.ReadLine() ?? "";
        var s = new StringBuilder();
        for (ConsoleKeyInfo k; (k = Console.ReadKey(true)).Key != ConsoleKey.Enter;)
            if (k.Key == ConsoleKey.Backspace) { if (s.Length > 0) s.Length--; }
            else if (k.KeyChar != '\0') s.Append(k.KeyChar);
        Console.WriteLine();
        return s.ToString();
    }
}
