using System.Collections.Concurrent;
using System.Data;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

/// <summary>
/// Who changed what: one row of [ChangeLog] per added or deleted record and per changed field, so it can be read on
/// the History screen or queried in SQL (view vHistory). [SaveLog] still keeps the full data after every save.
/// </summary>
public static class History
{
    public sealed record Change(string Area, string Action, string RecordId, string Item,
        string? Field = null, string? Old = null, string? New = null, decimal? OldAmount = null, decimal? NewAmount = null);

    private const string Table = @"CREATE TABLE [ChangeLog] (Id INT IDENTITY(1,1) PRIMARY KEY, SaveId INT NULL, At DATETIME2 NOT NULL,
  UserName NVARCHAR(100) NOT NULL, Fy NVARCHAR(7) NULL, Area NVARCHAR(40) NOT NULL, [Action] NVARCHAR(10) NOT NULL, RecordId NVARCHAR(100) NULL,
  Item NVARCHAR(500) NOT NULL, Field NVARCHAR(60) NULL, OldValue NVARCHAR(2000) NULL, NewValue NVARCHAR(2000) NULL,
  OldAmount DECIMAL(18,2) NULL, NewAmount DECIMAL(18,2) NULL);
CREATE INDEX IX_ChangeLog_At ON [ChangeLog] (At);";

    private const string View = @"CREATE VIEW [vHistory] AS SELECT c.Id, DATEADD(minute, DATEDIFF(minute, GETUTCDATE(), GETDATE()), c.At) AS ChangedAt,
  c.UserName, c.Fy, c.Area, c.[Action], c.Item, c.Field, c.OldValue, c.NewValue, c.OldAmount, c.NewAmount, s.Message, c.SaveId, c.RecordId
  FROM [ChangeLog] c LEFT JOIN [SaveLog] s ON s.Id = c.SaveId";

    // json section -> what a person calls it. payerMap and rules are the app's own memory, not edits someone made.
    private static readonly (string Key, string Area)[] Areas =
    {
        ("bankTxns", "Bank entry"), ("manualTxns", "Manual entry"), ("openingBalances", "Opening balance"), ("flatDues", "Dated flat dues"),
        ("demands", "Maintenance demand"), ("imports", "Statement upload"), ("ledgers", "Account head"), ("flats", "Flat"),
        ("vendors", "Party"), ("invoices", "Receivable/payable"), ("fds", "Deposit"), ("bankAccounts", "Bank account"),
    };
    private static readonly (string Key, string Label)[] Fields =
    {
        ("ledgerId", "account head"), ("flatNo", "flat"), ("splits", "split"), ("narration", "narration"), ("amount", "amount"),
        ("debit", "debit"), ("credit", "credit"), ("date", "date"), ("name", "name"), ("active", "active"), ("group", "group"), ("type", "type"),
        ("ownerName", "owner"), ("tenantName", "tenant"), ("ownerMobile", "owner mobile"), ("ownerContact", "owner contact"),
        ("tenantMobile", "tenant mobile"), ("tenantContact", "tenant contact"), ("monthlyMaintenance", "monthly maintenance"),
        ("status", "status"), ("reference", "reference"), ("vendor", "vendor"), ("vendorId", "linked party"), ("kind", "receivable or payable"), ("accountId", "receivable/payable account"), ("headId", "income/expense head"), ("party", "used for"), ("shows", "parties shown"), ("subType", "sub type"), ("address", "address"), ("contacts", "contacts"), ("gstin", "GSTIN"), ("notes", "notes"), ("paidDate", "paid date"), ("paidNote", "paid note"),
        ("mode", "mode"), ("principal", "principal"), ("rate", "rate"), ("maturityDate", "maturity date"), ("maturityAmount", "maturity amount"), ("instalment", "monthly instalment"), ("attachments", "attachments"),
    };
    private static readonly Dictionary<string, string> Settings = new()
    {
        ["appTitle"] = "full name", ["tenantName"] = "short name", ["defaultMaintenance"] = "usual monthly maintenance",
        ["fyStartMonth"] = "financial year start month", ["partySubTypes"] = "party sub types",
    };
    private static readonly HashSet<string> Money = new() { "amount", "debit", "credit", "monthlyMaintenance", "principal" };

    // ---------- working out what changed ----------
    public static List<Change> Diff(JsonObject? before, JsonObject after, IReadOnlyDictionary<string, string> ledgers)
    {
        var list = new List<Change>();
        foreach (var (key, area) in Areas)
        {
            var old = Rows(before, key);
            var now = Rows(after, key);
            foreach (var (id, row) in now)
            {
                old.TryGetValue(id, out var was);
                if (Deleted(row)) { if (was != null && !Deleted(was)) list.Add(new(area, "Deleted", id, Label(key, was, ledgers))); continue; }
                if (was == null || Deleted(was)) { list.Add(new(area, "Added", id, Label(key, row, ledgers))); continue; }
                foreach (var (field, label) in Fields)
                {
                    var a = Show(field, was[field], ledgers);
                    var b = Show(field, row[field], ledgers);
                    if (a == b) continue;
                    var money = Money.Contains(field);
                    list.Add(new(area, "Changed", id, Label(key, row, ledgers), label, a, b,
                        money ? Rupees(was[field]) : null, money ? Rupees(row[field]) : null));
                }
            }
            foreach (var (id, was) in old)
                if (!now.ContainsKey(id) && !Deleted(was)) list.Add(new(area, "Deleted", id, Label(key, was, ledgers)));
        }
        if (after["settings"] is JsonObject settings)
            foreach (var (key, label) in Settings)
            {
                var a = Text(before?["settings"]?[key]);
                var b = Text(settings[key]);
                if (b != null && a != b) list.Add(new("Association", "Changed", key, "Association settings", label, a, b));
            }
        return list;
    }

    private static Dictionary<string, JsonObject> Rows(JsonObject? doc, string key)
    {
        var rows = new Dictionary<string, JsonObject>();
        foreach (var n in doc?[key] as JsonArray ?? new JsonArray())
            if (n is JsonObject o && Text(o["id"]) is { } id) rows[id] = o;
        return rows;
    }

    private static bool Deleted(JsonObject row) => row["deleted"]?.GetValueKind() == JsonValueKind.True;
    private static string? Text(JsonNode? v) => v == null ? null : v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : v.ToJsonString();
    private static decimal? Rupees(JsonNode? v) =>
        v?.GetValueKind() == JsonValueKind.Number && decimal.TryParse(v.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var p) ? p / 100 : null;
    private static string Inr(decimal? v) => "₹" + (v ?? 0).ToString("N2", CultureInfo.GetCultureInfo("en-IN"));

    /// <summary>The flat or party a share of a split entry belongs to.</summary>
    private static string? Who(JsonObject share, IReadOnlyDictionary<string, string> names) =>
        Text(share["vendorId"]) is { Length: > 0 } id ? names.GetValueOrDefault(id, id) : Text(share["flatNo"]);

    private static string? Show(string field, JsonNode? v, IReadOnlyDictionary<string, string> ledgers)
    {
        if (v is JsonArray items)
            return items.Count == 0 ? null : string.Join(", ", items.OfType<JsonObject>().Select(i =>
                field == "splits" ? $"{Who(i, ledgers)} {Inr(Rupees(i["amount"]))}"
                : field == "contacts" ? string.Join(" ", new[] { Text(i["role"]) is "other" ? null : Text(i["role"]), Text(i["name"]), Text(i["phone"]), Text(i["phone2"]), Text(i["email"]) }.Where(x => !string.IsNullOrEmpty(x)))
                : Text(i["name"])));
        if (Money.Contains(field) && Rupees(v) is { } amount) return Inr(amount);
        var text = Text(v);
        if (string.IsNullOrEmpty(text)) return null;
        if (field is "ledgerId" or "vendorId" or "accountId" or "headId") return ledgers.GetValueOrDefault(text, text);
        return text is "true" ? "yes" : text is "false" ? "no" : text;
    }

    private static string Label(string key, JsonObject r, IReadOnlyDictionary<string, string> ledgers)
    {
        string? F(string f) => Text(r[f]);
        string Amount(string f) => Inr(Rupees(r[f]));
        var flat = string.IsNullOrEmpty(F("flatNo")) ? null : "Flat " + F("flatNo");
        var ledger = F("ledgerId") is { Length: > 0 } l ? ledgers.GetValueOrDefault(l, l) : null;
        var bits = key switch
        {
            "bankTxns" => new[] { F("date"), Clip(F("reference") ?? F("narration"), 60), Amount((Rupees(r["credit"]) ?? 0) != 0 ? "credit" : "debit") },
            "manualTxns" => new[] { F("date"), Clip(F("narration"), 60), Amount("amount") },
            "openingBalances" => new[] { ledger, flat, (Rupees(r["debit"]) ?? 0) != 0 ? Amount("debit") + " Dr" : Amount("credit") + " Cr" },
            "flatDues" or "demands" => new[] { flat, F("month") ?? F("date"), Amount("amount") },
            "imports" => new[] { F("fileName"), F("newCount") + " new rows" },
            "flats" => new[] { flat },
            "invoices" => new[] { F("vendor"), Amount("amount") },
            _ => new[] { F("name") ?? F("fdNo") ?? F("id") },
        };
        return string.Join(" · ", bits.Where(b => !string.IsNullOrEmpty(b)));
    }

    private static string? Clip(string? s, int max) => s == null || s.Length <= max ? s : s[..max];

    public static async Task<Dictionary<string, string>> Ledgers(SqlConnection db, SqlTransaction? tx)
    {
        var names = new Dictionary<string, string>();
        await using var cmd = Sql.Command(db, tx, "SELECT Id,Name FROM [Ledger] WHERE Name IS NOT NULL UNION ALL SELECT Id,Name FROM [Party] WHERE Name IS NOT NULL");
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) names[r.GetString(0)] = r.GetString(1);
        return names;
    }

    // ---------- writing ----------
    private static DataTable Buffer()
    {
        var t = new DataTable();
        foreach (var (name, type) in new (string, Type)[] { ("SaveId", typeof(int)), ("At", typeof(DateTime)), ("UserName", typeof(string)),
                     ("Fy", typeof(string)), ("Area", typeof(string)), ("Action", typeof(string)), ("RecordId", typeof(string)), ("Item", typeof(string)),
                     ("Field", typeof(string)), ("OldValue", typeof(string)), ("NewValue", typeof(string)), ("OldAmount", typeof(decimal)), ("NewAmount", typeof(decimal)) })
            t.Columns.Add(name, type);
        return t;
    }

    private static void Put(DataTable t, int? saveId, DateTime at, string user, string? fy, IEnumerable<Change> changes)
    {
        foreach (var c in changes)
            t.Rows.Add(new object?[] { saveId, at, user, fy, c.Area, c.Action, Clip(c.RecordId, 100), Clip(c.Item, 500), c.Field,
                Clip(c.Old, 2000), Clip(c.New, 2000), c.OldAmount, c.NewAmount }.Select(v => v ?? DBNull.Value).ToArray());
    }

    private static async Task Store(SqlConnection db, SqlTransaction? tx, DataTable rows)
    {
        if (rows.Rows.Count == 0) return;
        using var bulk = new SqlBulkCopy(db, SqlBulkCopyOptions.Default, tx) { DestinationTableName = "[ChangeLog]", BulkCopyTimeout = 300 };
        foreach (DataColumn c in rows.Columns) bulk.ColumnMappings.Add(c.ColumnName, c.ColumnName);
        await bulk.WriteToServerAsync(rows);
    }

    private static string? FyOf(string name) => name == "master.json" ? null : name[3..^5];

    /// <summary>Records what a save of one data set changed.</summary>
    public static async Task Saved(SqlConnection db, SqlTransaction tx, int saveId, string name, DateTime at, string user, JsonObject? before, JsonObject after)
    {
        var rows = Buffer();
        Put(rows, saveId, at, user, FyOf(name), Diff(before, after, await Ledgers(db, tx)));
        await Store(db, tx, rows);
    }

    /// <summary>A change made outside the books: a user or a financial year. Never pass a password.</summary>
    public static async Task Event(SqlConnection db, string user, string area, string action, string item, string? field = null, string? old = null, string? now = null)
    {
        var rows = Buffer();
        Put(rows, null, DateTime.UtcNow, user, null, new[] { new Change(area, action, item, item, field, old, now) });
        await Store(db, null, rows);
    }

    // ---------- first use: create the table and fill it from the saves already kept ----------
    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);
    private static readonly SemaphoreSlim One = new(1);

    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await One.WaitAsync();
        try
        {
            if (await Sql.Scalar(db, null, "SELECT OBJECT_ID('[ChangeLog]')") == null)
            {
                await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
                await Sql.Run(db, tx, Table);
                await Convert(db, tx);
                await tx.CommitAsync();
            }
            if (await Sql.Scalar(db, null, "SELECT OBJECT_ID('[vHistory]')") == null) await Sql.Run(db, null, View);
            Ready[db.Database] = true;
        }
        finally { One.Release(); }
    }

    private static async Task Convert(SqlConnection db, SqlTransaction tx)
    {
        var saves = new List<(int Id, string Name)>();
        await using (var cmd = Sql.Command(db, tx, "SELECT Id,DocName FROM [SaveLog] ORDER BY DocName,Id"))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) saves.Add((r.GetInt32(0), r.GetString(1)));
        var ledgers = await Ledgers(db, tx);
        var rows = Buffer();
        string? name = null;
        JsonObject? before = null;
        foreach (var save in saves)
        {
            if (save.Name != name) { name = save.Name; before = null; }
            DateTime at; string user; JsonObject after;
            await using (var cmd = Sql.Command(db, tx, "SELECT SavedAt,UserName,Snapshot FROM [SaveLog] WHERE Id=@i", ("@i", save.Id)))
            await using (var r = await cmd.ExecuteReaderAsync())
            {
                await r.ReadAsync();
                at = r.GetDateTime(0); user = r.GetString(1);
                after = JsonNode.Parse(Documents.Unzip((byte[])r[2]))!.AsObject();
            }
            // the first copy of a data set is where the history starts, not a change
            if (before != null) Put(rows, save.Id, at, user, FyOf(save.Name), Diff(before, after, ledgers));
            before = after;
        }
        await Store(db, tx, rows);
    }

    // ---------- reading ----------
    /// <summary>Saves, newest first, each with what it changed. The user list is shown only to admins.</summary>
    public static async Task<List<object>> List(SqlConnection db, int page, string? area, string? user, string? q, bool admin)
    {
        const int Size = 30, Shown = 200;
        var where = "1=1";
        var args = new List<(string, object)>();
        if (!admin) where += " AND Area<>'User'";
        if (!string.IsNullOrEmpty(area)) { where += " AND Area=@area"; args.Add(("@area", area)); }
        if (!string.IsNullOrEmpty(user)) { where += " AND UserName=@user"; args.Add(("@user", user)); }
        if (!string.IsNullOrWhiteSpace(q))
        {
            where += " AND (Item LIKE @q OR OldValue LIKE @q OR NewValue LIKE @q OR Field LIKE @q)";
            args.Add(("@q", "%" + q.Trim().Replace("[", "[[]").Replace("%", "[%]").Replace("_", "[_]") + "%"));
        }
        var first = (Math.Max(page, 1) - 1) * Size;
        var groups = new List<int>();
        var paging = $@";WITH g AS (SELECT ISNULL(SaveId,-Id) AS G, MAX(At) AS At FROM [ChangeLog] WHERE {where} GROUP BY ISNULL(SaveId,-Id)),
p AS (SELECT G, ROW_NUMBER() OVER (ORDER BY At DESC, G DESC) AS n FROM g) SELECT G FROM p WHERE n>@a AND n<=@b ORDER BY n";
        await using (var cmd = Sql.Command(db, null, paging, args.Append(("@a", (object)first)).Append(("@b", first + Size)).ToArray()))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) groups.Add(r.GetInt32(0));

        var list = new List<object>();
        foreach (var g in groups)
        {
            var match = (g > 0 ? "SaveId=@g" : "Id=-@g") + " AND " + where;
            var all = args.Append(("@g", (object)g)).ToArray();
            var total = (int)(await Sql.Scalar(db, null, $"SELECT COUNT(*) FROM [ChangeLog] WHERE {match}", all))!;
            var changes = new List<object>();
            DateTime at = default; var by = "";
            await using var cmd = Sql.Command(db, null,
                $"SELECT TOP {Shown} At,UserName,Fy,Area,[Action],Item,Field,OldValue,NewValue FROM [ChangeLog] WHERE {match} ORDER BY Id", all);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                string? S(int i) => r.IsDBNull(i) ? null : r.GetString(i);
                at = DateTime.SpecifyKind(r.GetDateTime(0), DateTimeKind.Utc); by = r.GetString(1);
                changes.Add(new { fy = S(2), area = S(3), action = S(4), item = S(5), field = S(6), old = S(7), now = S(8) });
            }
            await r.CloseAsync();
            var message = g > 0 ? (string?)await Sql.Scalar(db, null, "SELECT Message FROM [SaveLog] WHERE Id=@g", ("@g", g)) : null;
            list.Add(new { id = g, at, user = by, message, total, changes });
        }
        return list;
    }

    public static async Task<object> Filters(SqlConnection db, bool admin)
    {
        async Task<List<string>> Column(string name)
        {
            var values = new List<string>();
            await using var cmd = Sql.Command(db, null, $"SELECT DISTINCT {name} FROM [ChangeLog] ORDER BY {name}");
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) values.Add(r.GetString(0));
            return values;
        }
        var areas = await Column("Area");
        if (!admin) areas.Remove("User");
        return new { areas, users = await Column("UserName") };
    }
}
