using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

/// <summary>
/// Registrations, and the flat owners who sign in to see their own statement. They are kept apart from the staff users,
/// in their own tables with their own sessions: every other endpoint knows only staff sessions, so nothing else is open
/// to an owner, and an older copy of the server sharing the database does not see these accounts at all. Anyone may
/// register; an admin who gives a registration a staff role moves it to the staff users (see <see cref="Grant"/>).
/// </summary>
public static class Owners
{
    private const int MaxWaiting = 200, PerHour = 5;
    private static readonly Dictionary<string, List<DateTime>> Registrations = new();

    public static Task Ensure(SqlConnection db) => Sql.Run(db, null, @"
IF OBJECT_ID('[OwnerUser]') IS NULL CREATE TABLE [OwnerUser] (UserName NVARCHAR(100) NOT NULL PRIMARY KEY, [Password] NVARCHAR(200) NOT NULL,
  FullName NVARCHAR(200) NOT NULL, Mobile NVARCHAR(30) NOT NULL, FlatAsked NVARCHAR(30) NOT NULL, Flats NVARCHAR(1000) NOT NULL DEFAULT '',
  Approved BIT NOT NULL DEFAULT 0, CreatedAt DATETIME2 NOT NULL);
IF OBJECT_ID('[OwnerSession]') IS NULL CREATE TABLE [OwnerSession] (TokenHash VARBINARY(32) NOT NULL PRIMARY KEY,
  UserName NVARCHAR(100) NOT NULL REFERENCES [OwnerUser](UserName) ON DELETE CASCADE, ExpiresAt DATETIME2 NOT NULL);");

    // ---------- passwords: only a salted hash is kept; upper and lower case are the same ----------
    private static string Hash(string password, byte[]? salt = null)
    {
        salt ??= RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password.ToUpperInvariant(), salt, 100_000, HashAlgorithmName.SHA256, 32);
        return Convert.ToBase64String(salt) + "." + Convert.ToBase64String(hash);
    }

    private static bool Matches(string password, string stored)
    {
        var salt = Convert.FromBase64String(stored.Split('.')[0]);
        return CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Hash(password, salt)), Encoding.ASCII.GetBytes(stored));
    }

    private static byte[] TokenHash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    private static async Task<string?> Find(SqlConnection db, string name) =>
        (string?)await Sql.Scalar(db, null, "SELECT UserName FROM [OwnerUser] WHERE UserName=@u", ("@u", name));

    public static async Task<bool> Taken(SqlConnection db, string name) =>
        await Find(db, name) != null || await Sql.Scalar(db, null, "SELECT UserName FROM [AppUser] WHERE UserName=@u", ("@u", name)) != null;

    private static async Task<(string Name, string Password, string Full, string Mobile, string Flat)> Checked(SqlConnection db, RegisterBody b)
    {
        string name = (b.User ?? "").Trim(), password = b.Password ?? "", full = (b.Name ?? "").Trim(), mobile = (b.Mobile ?? "").Trim(), flat = (b.Flat ?? "").Trim();
        if (full.Length is 0 or > 200) throw new InvalidDataException("Enter your name");
        if (flat.Length > 0 && !Regex.IsMatch(flat, @"^[A-Za-z0-9 /-]{1,30}$")) throw new InvalidDataException("Check the flat number");
        if (mobile.Count(char.IsDigit) < 10 || mobile.Length > 30 || !Regex.IsMatch(mobile, @"^[0-9+ ()-]+$")) throw new InvalidDataException("Enter your mobile number");
        if (!Regex.IsMatch(name, @"^[A-Za-z0-9._@ -]{1,100}$")) throw new InvalidDataException("Use letters, digits, spaces and . _ - @ in the login ID");
        static string Plain(string s) => new(s.Where(char.IsLetterOrDigit).ToArray());
        if (flat.Length > 0 && !Plain(name).Contains(Plain(flat), StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException($"Include your flat number in the login ID, for example {flat}-yourname");
        if (password.Length is 0 or > 100) throw new InvalidDataException("Enter a password of up to 100 characters");
        if (await Taken(db, name)) throw new InvalidDataException("That login ID is already taken. Choose another.");
        return (name, password, full, mobile, flat);
    }

    private static Task Insert(SqlConnection db, (string Name, string Password, string Full, string Mobile, string Flat) o, string flats, bool approved) =>
        Sql.Run(db, null, "INSERT INTO [OwnerUser] (UserName,[Password],FullName,Mobile,FlatAsked,Flats,Approved,CreatedAt) VALUES (@u,@p,@n,@m,@f,@l,@a,@t)",
            ("@u", o.Name), ("@p", Hash(o.Password)), ("@n", o.Full), ("@m", o.Mobile), ("@f", o.Flat), ("@l", flats), ("@a", approved), ("@t", DateTime.UtcNow));

    /// <summary>Anyone may ask. Nothing is opened until an admin approves, and nothing about the flat is said back.</summary>
    public static async Task Register(SqlConnection db, RegisterBody b, string caller)
    {
        lock (Registrations)
        {
            var now = DateTime.UtcNow;
            foreach (var old in Registrations.Where(r => r.Value.All(t => t < now.AddHours(-1))).Select(r => r.Key).ToList()) Registrations.Remove(old);
            if (Registrations.TryGetValue(caller, out var times) && times.Count(t => t > now.AddHours(-1)) >= PerHour)
                throw new InvalidDataException("Too many registrations from here. Try again later.");
        }
        if ((int)(await Sql.Scalar(db, null, "SELECT COUNT(*) FROM [OwnerUser] WHERE Approved=0"))! >= MaxWaiting)
            throw new InvalidDataException("Too many registrations are waiting. Please contact the association.");
        var owner = await Checked(db, b);
        await Insert(db, owner, "", false);
        lock (Registrations)
        {
            if (!Registrations.TryGetValue(caller, out var times)) Registrations[caller] = times = new();
            times.Add(DateTime.UtcNow);
        }
    }

    /// <summary>Null for a wrong name or password; a token that is null means the account still waits for approval.</summary>
    public static async Task<(string User, string? Token)?> Login(SqlConnection db, string user, string password, string prefix, string caller)
    {
        if (user.Length > 100 || password.Length > 100) return null;
        string? name = null, stored = null;
        var approved = false;
        await using (var cmd = Sql.Command(db, null, "SELECT UserName,[Password],Approved FROM [OwnerUser] WHERE UserName=@u", ("@u", user)))
        await using (var r = await cmd.ExecuteReaderAsync())
            if (await r.ReadAsync()) { name = r.GetString(0); stored = r.GetString(1); approved = r.GetBoolean(2); }
        var key = $"{db.Database}/{(name ?? user).Normalize(NormalizationForm.FormKC).Trim()}/{caller}";
        if (!Auth.MayTry(key, DateTime.UtcNow)) return null;
        if (stored == null || !Matches(password, stored)) return null;
        Auth.Passed(key);
        if (!approved) return (name!, null);
        var token = prefix + ".O" + Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        await Sql.Run(db, null, "DELETE FROM [OwnerSession] WHERE ExpiresAt < @n", ("@n", DateTime.UtcNow));
        await Sql.Run(db, null, "INSERT INTO [OwnerSession] (TokenHash,UserName,ExpiresAt) VALUES (@t,@u,@e)",
            ("@t", TokenHash(token)), ("@u", name!), ("@e", DateTime.UtcNow.AddDays(90)));
        return (name!, token);
    }

    private static string Bearer(HttpRequest r) => r.Headers.Authorization.ToString().Replace("Bearer ", "");

    /// <summary>The signed-in owner and the flats the admin gave them, or null.</summary>
    public static async Task<(string User, string[] Flats)?> Check(SqlConnection db, HttpRequest request)
    {
        await using var cmd = Sql.Command(db, null,
            "SELECT u.UserName,u.Flats FROM [OwnerSession] s JOIN [OwnerUser] u ON u.UserName=s.UserName WHERE s.TokenHash=@t AND s.ExpiresAt > @n AND u.Approved=1",
            ("@t", TokenHash(Bearer(request))), ("@n", DateTime.UtcNow));
        await using var r = await cmd.ExecuteReaderAsync();
        return await r.ReadAsync() ? (r.GetString(0), Split(r.GetString(1))) : null;
    }

    public static Task Logout(SqlConnection db, HttpRequest request) =>
        Sql.Run(db, null, "DELETE FROM [OwnerSession] WHERE TokenHash=@t", ("@t", TokenHash(Bearer(request))));

    private static string[] Split(string flats) => flats.Split('\n', StringSplitOptions.RemoveEmptyEntries);

    // ---------- for admins ----------
    public static async Task<List<object>> List(SqlConnection db)
    {
        await using var cmd = Sql.Command(db, null, "SELECT UserName,FullName,Mobile,FlatAsked,Flats,Approved FROM [OwnerUser] o WHERE NOT EXISTS (SELECT 1 FROM [AppUser] a WHERE a.UserName=o.UserName) ORDER BY Approved,UserName");
        await using var r = await cmd.ExecuteReaderAsync();
        var list = new List<object>();
        while (await r.ReadAsync())
            list.Add(new { user = r.GetString(0), name = r.GetString(1), mobile = r.GetString(2), flatAsked = r.GetString(3), flats = Split(r.GetString(4)), approved = r.GetBoolean(5) });
        return list;
    }

    private static string Join(string[]? flats)
    {
        var list = (flats ?? []).Select(f => f.Trim()).Where(f => f.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (list.Count == 0) throw new InvalidDataException("Choose the flat");
        var joined = string.Join('\n', list);
        return joined.Length <= 1000 ? joined : throw new InvalidDataException("Too many flats");
    }

    /// <summary>An owner entered by an admin needs no approval.</summary>
    public static async Task Add(SqlConnection db, RegisterBody b, string[]? flats)
    {
        var joined = Join(flats);
        await Insert(db, await Checked(db, b with { Flat = joined.Split('\n')[0], Mobile = string.IsNullOrWhiteSpace(b.Mobile) ? "0000000000" : b.Mobile }), joined, true);
    }

    /// <summary>Approves, changes the flats, and sets a new password when one is given.</summary>
    public static async Task Save(SqlConnection db, string name, string[]? flats, string? password)
    {
        var user = await Find(db, name) ?? throw new InvalidDataException("That user no longer exists");
        if (await Sql.Scalar(db, null, "SELECT UserName FROM [AppUser] WHERE UserName=@u", ("@u", user)) != null) throw new InvalidDataException($"{user} already has another role");
        var joined = Join(flats);
        if (password?.Length > 100) throw new InvalidDataException("The password can be at most 100 characters");
        await Sql.Run(db, null, "UPDATE [OwnerUser] SET Flats=@f, Approved=1 WHERE UserName=@u", ("@f", joined), ("@u", user));
        if (string.IsNullOrEmpty(password)) return;
        await Sql.Run(db, null, "UPDATE [OwnerUser] SET [Password]=@p WHERE UserName=@u", ("@p", Hash(password)), ("@u", user));
        await Sql.Run(db, null, "DELETE FROM [OwnerSession] WHERE UserName=@u", ("@u", user));
    }

    /// <summary>
    /// Approves a registration as a staff user. The staff list holds passwords as typed, which a registration does not
    /// have: the password stays empty there until the first sign-in, which is checked against the registration.
    /// </summary>
    public static async Task Grant(SqlConnection db, string name, string role, string? password)
    {
        var user = await Find(db, name) ?? throw new InvalidDataException("That user no longer exists");
        if (role is not ("admin" or "write" or "read")) throw new InvalidDataException("Choose a role");
        if (password?.Length > 100) throw new InvalidDataException("The password can be at most 100 characters");
        if (await Sql.Scalar(db, null, "SELECT UserName FROM [AppUser] WHERE UserName=@u", ("@u", user)) != null)
            throw new InvalidDataException($"{user} already exists");
        await Sql.Run(db, null, "INSERT INTO [AppUser] (UserName,[Password],Role) VALUES (@u,NULL,@r)", ("@u", user), ("@r", role));
        if (!string.IsNullOrEmpty(password)) { await Auth.SaveUser(db, user, password, role); await Remove(db, user); }
        else await Sql.Run(db, null, "DELETE FROM [OwnerSession] WHERE UserName=@u", ("@u", user));
    }

    /// <summary>The first sign-in of someone approved as staff: a right password is moved to the staff list.</summary>
    public static async Task<bool> FirstSignIn(SqlConnection db, string name, string password)
    {
        var stored = (string?)await Sql.Scalar(db, null, "SELECT [Password] FROM [OwnerUser] WHERE UserName=@u", ("@u", name));
        if (stored == null || password.Length > 100 || !Matches(password, stored)) return false;
        await Sql.Run(db, null, "UPDATE [AppUser] SET [Password]=@p WHERE UserName=@u", ("@p", password), ("@u", name));
        await Remove(db, name);
        return true;
    }

    public static Task Remove(SqlConnection db, string name) => Sql.Run(db, null, "DELETE FROM [OwnerUser] WHERE UserName=@u", ("@u", name));

    // ---------- the statement ----------
    private const string Account = "MAINT_RECV";

    /// <summary>
    /// The books of one year cut down to what concerns the owner's flats, in the shape the app reads. Everything is
    /// built afresh from named fields, so nothing about other flats or the association's accounts can ride along.
    /// </summary>
    public static async Task<JsonObject> Statement(SqlConnection db, string[] mine, string? fy)
    {
        var years = (await Years.List(db)).Select(y => (string)y.GetType().GetProperty("fy")!.GetValue(y)!).ToList();
        var today = DateTime.Today;
        var startMonth = await Years.StartMonth(db, null);
        var start = today.Month >= startMonth ? today.Year : today.Year - 1;
        var current = $"{start}-{(start + 1) % 100:00}";
        var year = fy != null && years.Contains(fy) ? fy : years.Contains(current) ? current : years.FirstOrDefault() ?? current;

        await using var tx = (SqlTransaction)await db.BeginTransactionAsync(IsolationLevel.RepeatableRead);
        var master = (await Documents.Read(db, tx, "master.json"))?.Doc ?? new JsonObject();
        var data = (await Documents.Read(db, tx, $"fy-{year}.json"))?.Doc ?? new JsonObject();
        await tx.CommitAsync();

        return Cut(master, data, mine, year, years, startMonth);
    }

    private static string Text(JsonNode? row, string field) => row?[field]?.ToString() ?? "";
    private static long Number(JsonNode? row, string field) => row?[field] is JsonValue v && long.TryParse(v.ToString(), out var n) ? n : 0;
    private static IEnumerable<JsonNode> Live(JsonObject doc, string list) =>
        (doc[list] as JsonArray ?? new JsonArray()).Where(r => r is JsonObject && r["deleted"]?.ToString() != "true")!;

    private static JsonObject Keep(JsonNode row, params string[] fields)
    {
        var o = new JsonObject();
        foreach (var f in fields) if (row[f] is { } v) o[f] = v.DeepClone();
        return o;
    }

    public static JsonObject Cut(JsonObject master, JsonObject data, string[] mine, string year, List<string> years, int startMonth)
    {
        var flats = new HashSet<string>(mine, StringComparer.Ordinal);
        bool Mine(JsonNode? row) => flats.Contains(Text(row, "flatNo"));
        JsonArray Rows(IEnumerable<JsonObject> rows) => new(rows.Select(r => (JsonNode)r).ToArray());

        var opening = Live(data, "openingBalances").Where(r => Mine(r) && Text(r, "ledgerId") == Account)
            .Select(r => Keep(r, "id", "ledgerId", "flatNo", "debit", "credit"));
        var dues = Live(data, "flatDues").Where(Mine).Select(r => Keep(r, "id", "flatNo", "date", "reference", "narration", "amount"));
        var demands = Live(data, "demands").Where(Mine).Select(r => Keep(r, "id", "flatNo", "month", "amount"));

        // an entry shared between parties is handed over as one entry for each of the owner's shares, and only those
        IEnumerable<(string? Flat, long Amount, string Note)> Shares(JsonNode row, long total)
        {
            var splits = row["splits"] as JsonArray;
            if (splits is { Count: > 0 } && splits.Sum(s => Number(s, "amount")) == total)
            {
                foreach (var s in splits.Where(Mine))
                    yield return (Text(s, "flatNo"), Number(s, "amount"), $" (flat {Text(s, "flatNo")}: {Number(s, "amount") / 100m:0.00} of {total / 100m:0.00})");
            }
            else if (Mine(row)) yield return (Text(row, "flatNo"), total, "");
        }

        // what was paid in all, for an entry shared with flats that are not this owner's: a payment is shown whole
        var paid = new JsonObject();
        void Full(JsonNode row, long total) { if (row["splits"] is JsonArray s && s.Any(Mine) && s.Sum(x => Number(x, "amount")) == total) paid[Text(row, "id")] = total; }

        var bank = Live(data, "bankTxns").Where(t => Text(t, "status") == "tagged" && Text(t, "ledgerId") == Account).SelectMany(t =>
        {
            var credit = Number(t, "credit");
            if (credit != 0) Full(t, credit);
            return Shares(t, credit != 0 ? credit : Number(t, "debit")).Select(s =>
            {
                var o = Keep(t, "id", "date", "reference", "status", "ledgerId");
                var narration = Text(t, "narration");
                o["narration"] = (narration.Length > 0 ? narration : Text(t, "reference")) + s.Note;
                o["flatNo"] = s.Flat;
                o["credit"] = credit != 0 ? s.Amount : 0;
                o["debit"] = credit != 0 ? 0 : s.Amount;
                return o;
            });
        }).ToList();

        var cash = Live(data, "manualTxns").Where(t => Text(t, "ledgerId") == Account).SelectMany(t =>
            { Full(t, Number(t, "amount")); return Shares(t, Number(t, "amount")).Select(s =>
            {
                var o = Keep(t, "id", "date", "type", "mode", "ledgerId");
                o["narration"] = Text(t, "narration") + s.Note;
                o["flatNo"] = s.Flat;
                o["amount"] = s.Amount;
                return o;
            }); }).ToList();

        var bills = Live(master, "invoices").Where(b => Mine(b) && Text(b, "accountId") == Account && Text(b, "headId").Length > 0)
            .Select(b => Keep(b, "id", "kind", "accountId", "headId", "flatNo", "date", "reference", "narration", "amount"));

        // the names of the other side of these entries (bank, cash, the income heads), and of no other account
        var contra = new HashSet<string>(Live(master, "invoices").Where(Mine).Select(b => Text(b, "headId"))) { "BANK", "CASH", "MAINT_INC" };
        var accounts = new JsonObject();
        foreach (var l in Live(master, "ledgers").Where(l => contra.Contains(Text(l, "id")))) accounts[Text(l, "id")] = Text(l, "name");

        var title = Text(master["settings"], "appTitle");
        return new JsonObject
        {
            ["title"] = title,
            ["startMonth"] = startMonth,
            ["accounts"] = accounts,
            ["paidInFull"] = paid,
            ["years"] = new JsonArray(years.Select(y => (JsonNode)JsonValue.Create(y)!).ToArray()),
            ["master"] = new JsonObject
            {
                ["schema"] = 1, ["ledgers"] = new JsonArray(), ["bankAccounts"] = new JsonArray(), ["vendors"] = new JsonArray(), ["settings"] = new JsonObject(),
                ["flats"] = Rows(Live(master, "flats").Where(Mine).Select(f => Keep(f, "id", "flatNo", "ownerName"))),
                ["invoices"] = Rows(bills),
            },
            ["data"] = new JsonObject
            {
                ["schema"] = 1, ["fy"] = year, ["openingBalances"] = Rows(opening), ["flatDues"] = Rows(dues), ["demands"] = Rows(demands),
                ["bankTxns"] = Rows(bank), ["manualTxns"] = Rows(cash), ["imports"] = new JsonArray(),
            },
        };
    }
}

public record RegisterBody(string? Code, string? Name, string? Flat, string? Mobile, string? User, string? Password);
public record OwnerBody(string[]? Flats, string? Password, string? User, string? Name, string? Mobile, string? Role = null);
