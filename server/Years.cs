using System.Collections.Concurrent;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

/// <summary>The financial years of one association (table FinYear). A closed year cannot be changed.</summary>
public static class Years
{
    public const string Table = @"CREATE TABLE [FinYear] (Fy NVARCHAR(7) NOT NULL PRIMARY KEY, StartDate DATE NOT NULL, EndDate DATE NOT NULL,
  Status NVARCHAR(10) NOT NULL DEFAULT 'open' CHECK (Status IN ('open','closed')), ClosedBy NVARCHAR(100) NULL, ClosedAt DATETIME2 NULL);";

    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Databases made before this table get it, filled with the years they already hold.</summary>
    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await Sql.Run(db, null, "IF OBJECT_ID('[FinYear]') IS NULL " + Table);
        var names = new List<string>();
        await using (var cmd = Sql.Command(db, null, "SELECT Name FROM [Document] WHERE Name LIKE 'fy-%'"))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) names.Add(r.GetString(0));
        foreach (var name in names) await Insert(db, null, name[3..^5]);
        if ((int)(await Sql.Scalar(db, null, "SELECT COUNT(*) FROM [FinYear]"))! == 0) await Insert(db, null, Current(await StartMonth(db, null)));
        Ready[db.Database] = true;
    }

    private static string Current(int startMonth)
    {
        var today = DateTime.Today;
        var y = today.Month >= startMonth ? today.Year : today.Year - 1;
        return $"{y}-{(y + 1) % 100:00}";
    }

    public static async Task<int> StartMonth(SqlConnection db, SqlTransaction? tx) =>
        int.TryParse((string?)await Sql.Scalar(db, tx, "SELECT [Value] FROM [Setting] WHERE [Key]='fyStartMonth'"), out var m) && m is >= 1 and <= 12 ? m : 4;

    /// <summary>Adds the year as open unless it is already there.</summary>
    public static async Task<bool> Insert(SqlConnection db, SqlTransaction? tx, string fy)
    {
        if (!Regex.IsMatch(fy, @"^\d{4}-\d{2}$") || (int.Parse(fy[..4], CultureInfo.InvariantCulture) + 1) % 100 != int.Parse(fy[5..], CultureInfo.InvariantCulture))
            throw new InvalidDataException("A financial year looks like 2027-28");
        var start = new DateTime(int.Parse(fy[..4], CultureInfo.InvariantCulture), await StartMonth(db, tx), 1);
        return await Sql.Run(db, tx, "INSERT INTO [FinYear] (Fy,StartDate,EndDate) SELECT @f,@s,@e WHERE NOT EXISTS (SELECT 1 FROM [FinYear] WHERE Fy=@f)",
            ("@f", fy), ("@s", start), ("@e", start.AddYears(1).AddDays(-1))) > 0;
    }

    public static async Task<List<object>> List(SqlConnection db)
    {
        await using var cmd = Sql.Command(db, null, "SELECT Fy,StartDate,EndDate,Status,ClosedBy FROM [FinYear] ORDER BY Fy DESC");
        await using var r = await cmd.ExecuteReaderAsync();
        var list = new List<object>();
        while (await r.ReadAsync())
            list.Add(new { fy = r.GetString(0), start = r.GetDateTime(1).ToString("yyyy-MM-dd"), end = r.GetDateTime(2).ToString("yyyy-MM-dd"),
                status = r.GetString(3), closedBy = r.IsDBNull(4) ? null : r.GetString(4) });
        return list;
    }

    public static async Task Add(SqlConnection db, string fy)
    {
        if (!await Insert(db, null, fy)) throw new InvalidDataException($"{fy} is already there");
    }

    public static async Task SetStatus(SqlConnection db, string fy, string status, string user)
    {
        if (status is not ("open" or "closed")) throw new InvalidDataException("A year is open or closed");
        var sql = status == "closed"
            ? "UPDATE [FinYear] SET Status='closed', ClosedBy=@u, ClosedAt=@a WHERE Fy=@f"
            : "UPDATE [FinYear] SET Status='open', ClosedBy=NULL, ClosedAt=NULL WHERE Fy=@f";
        if (await Sql.Run(db, null, sql, ("@f", fy), ("@u", user), ("@a", DateTime.UtcNow)) == 0) throw new InvalidDataException($"No financial year {fy}");
    }

    /// <summary>
    /// Bills are kept with the books, not in a year's document, but are posted to the accounts of the year they are
    /// dated in. Called inside a save of the books: a closed year's posted bills must come through it unchanged.
    /// </summary>
    public static async Task RequireClosedBills(SqlConnection db, SqlTransaction tx, JsonNode? before, JsonObject after)
    {
        var closed = new List<(string Fy, string From, string To)>();
        await using (var cmd = Sql.Command(db, tx, "SELECT Fy,StartDate,EndDate FROM [FinYear] WITH (HOLDLOCK) WHERE Status='closed'"))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) closed.Add((r.GetString(0), r.GetDateTime(1).ToString("yyyy-MM-dd"), r.GetDateTime(2).ToString("yyyy-MM-dd")));

        static string Text(JsonNode? bill, string field) => bill![field]?.ToString() ?? "";
        static List<string> Posted(JsonNode? doc, string from, string to) => (doc?["invoices"] as JsonArray ?? new JsonArray())
            .Where(b => b!["deleted"]?.ToString() != "true" && Text(b, "accountId") != "" && Text(b, "headId") != ""
                && string.CompareOrdinal(Text(b, "date"), from) >= 0 && string.CompareOrdinal(Text(b, "date"), to) <= 0)
            .Select(b => string.Join("|", new[] { "id", "date", "amount", "accountId", "headId", "flatNo", "vendorId" }.Select(f => Text(b, f)))
                + "|" + (Text(b, "kind") == "receivable"))
            .Order(StringComparer.Ordinal).ToList();

        foreach (var year in closed)
            if (!Posted(before, year.From, year.To).SequenceEqual(Posted(after, year.From, year.To)))
                throw new InvalidDataException($"{year.Fy} is closed, so its bills cannot be added, changed or deleted");
    }

    /// <summary>Called inside a save; holds the row so the year cannot be closed until the save ends.</summary>
    public static async Task RequireOpen(SqlConnection db, SqlTransaction tx, string fy)
    {
        var status = (string?)await Sql.Scalar(db, tx, "SELECT Status FROM [FinYear] WITH (HOLDLOCK) WHERE Fy=@f", ("@f", fy));
        if (status == null) throw new InvalidDataException($"{fy} is not in Financial years; an admin can add it");
        if (status != "open") throw new InvalidDataException($"{fy} is closed");
    }
}
