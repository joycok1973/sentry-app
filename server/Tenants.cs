using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

public sealed record Tenant(string Code, string Name, string Database, bool Active);

/// <summary>One database per association, listed in the platform database.</summary>
public sealed class Tenants(Func<string> settings, string platformDatabase)
{
    /// <summary>The token prefix of platform administrators; no association code can look like it.</summary>
    public const string Platform = "~";

    private string For(string database) => new SqlConnectionStringBuilder(settings()) { InitialCatalog = database }.ConnectionString;
    public Task<SqlConnection> OpenPlatform() => Sql.Open(For(platformDatabase));
    public async Task<SqlConnection> Open(Tenant t)
    {
        var db = await Sql.Open(For(t.Database));
        try { await Years.Ensure(db); await Vendors.Ensure(db); await History.Ensure(db); await DuesReports.Ensure(db); await SavedReports.Ensure(db); await AccessLog.Ensure(db); await Owners.Ensure(db); await BillMatches.Ensure(db); }
        catch { await db.DisposeAsync(); throw; }
        return db;
    }

    public static string Code(string code)
    {
        code = code.Trim().ToUpperInvariant();
        return Regex.IsMatch(code, "^[A-Z0-9]{2,20}$") ? code : throw new InvalidDataException("The code is 2 to 20 letters or digits");
    }

    public async Task<List<Tenant>> List()
    {
        await using var db = await OpenPlatform();
        await using var cmd = Sql.Command(db, null, "SELECT Code,Name,DbName,Active FROM [Tenant] ORDER BY Code");
        await using var r = await cmd.ExecuteReaderAsync();
        var list = new List<Tenant>();
        while (await r.ReadAsync()) list.Add(new Tenant(r.GetString(0), r.GetString(1), r.GetString(2), r.GetBoolean(3)));
        return list;
    }

    /// <summary>Null when there is no such association or it has been switched off.</summary>
    public async Task<Tenant?> Find(string code) =>
        (await List()).FirstOrDefault(t => t.Active && string.Equals(t.Code, code.Trim(), StringComparison.OrdinalIgnoreCase));

    public async Task SetActive(string code, bool active)
    {
        await using var db = await OpenPlatform();
        await Sql.Run(db, null, "UPDATE [Tenant] SET Active=@a WHERE Code=@c", ("@a", active), ("@c", code));
    }

    /// <summary>Creates the platform database and its tables if they are not there yet.</summary>
    public async Task Init()
    {
        if (!Regex.IsMatch(platformDatabase, "^[A-Za-z0-9_]+$")) throw new ArgumentException("Bad platform database name");
        await using (var master = await Sql.Open(For("master")))
            if (await Sql.Scalar(master, null, "SELECT DB_ID(@d)", ("@d", platformDatabase)) == null)
                await Sql.Run(master, null, $"CREATE DATABASE [{platformDatabase}]");
        await using var db = await OpenPlatform();
        if (await Sql.Scalar(db, null, "SELECT OBJECT_ID('Tenant')") == null) await RunScript(db, "platform-schema.sql");
    }

    /// <summary>Lists a database that already holds books, such as the first association's.</summary>
    public async Task Register(string code, string name, string database)
    {
        await using (var books = await Sql.Open(For(database)))
            if (await Sql.Scalar(books, null, "SELECT OBJECT_ID('Document')") == null) throw new InvalidDataException($"{database} does not hold the app's tables");
        await using var db = await OpenPlatform();
        await Sql.Run(db, null, "INSERT INTO [Tenant] (Code,Name,DbName,Active,CreatedAt) VALUES (@c,@n,@d,1,@t)",
            ("@c", Code(code)), ("@n", name.Trim()), ("@d", database), ("@t", DateTime.UtcNow));
    }

    /// <summary>A new association: its own empty database and its first administrator.</summary>
    public async Task Create(string code, string name, string admin, string password, int startMonth)
    {
        code = Code(code);
        name = name.Trim(); admin = admin.Trim();
        if (name.Length is 0 or > 200) throw new InvalidDataException("Enter a name of up to 200 characters");
        if (admin.Length is 0 or > 100 || password.Length is 0 or > 100) throw new InvalidDataException("Enter the administrator's name and password");
        if (startMonth is < 1 or > 12) throw new InvalidDataException("Choose the month the financial year starts");
        if ((await List()).Any(t => t.Code == code)) throw new InvalidDataException($"The code {code} is already used");
        var database = "Acc_" + code;
        await using var master = await Sql.Open(For("master"));
        // never adopt a database someone else made
        if (await Sql.Scalar(master, null, "SELECT DB_ID(@d)", ("@d", database)) != null) throw new InvalidDataException($"A database named {database} already exists");
        await Sql.Run(master, null, $"CREATE DATABASE [{database}]");
        try
        {
            await using (var books = await Sql.Open(For(database)))
            {
                await RunScript(books, "schema.sql");
                await Sql.Run(books, null, "INSERT INTO [Setting] ([Key],[Value],IsNumber) VALUES ('fyStartMonth',@m,1)", ("@m", startMonth.ToString()));
                await Auth.SaveUser(books, admin, password, "admin");
            }
            await Register(code, name, database);
        }
        catch
        {
            SqlConnection.ClearAllPools();
            await Sql.Run(master, null, $"DROP DATABASE [{database}]");   // only the one made just above
            throw;
        }
    }

    private static async Task RunScript(SqlConnection db, string file)
    {
        await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
        await Sql.Run(db, tx, await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, file)));
        await tx.CommitAsync();
    }
}
