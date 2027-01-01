using System.Data;
using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

/// <summary>Turns the app's two documents (master and one per financial year) into table rows and back.</summary>
public static class Documents
{
    private sealed record Table(string Json, string Name, string Columns)
    {
        // "field:kind", kind = s text, i int, l big int (money), f float, b bool, d date
        public (string Field, string Column, char Kind)[] Cols { get; } = Columns.Split(' ')
            .Select(c => (c[..^2], char.ToUpperInvariant(c[0]) + c[1..^2], c[^1])).ToArray();
        /// <summary>For a table holding more than one list: which rows are this list's.</summary>
        public string? Rows { get; init; }
    }

    private const string Rec = " rev:i updatedAt:s updatedBy:s deleted:b";

    private static readonly Table[] Master =
    {
        new("ledgers", "Ledger", "id:s code:s name:s type:s group:s isBank:b isCash:b isFlatLedger:b system:b active:b party:s shows:s" + Rec),
        // flats are receivable parties with a flat number: they share the Party table with everyone else
        new("flats", "Party", "id:s flatNo:s ownerName:s tenantName:s phone:s ownerMobile:s ownerContact:s tenantMobile:s tenantContact:s monthlyMaintenance:l active:b address:s gstin:s notes:s" + Rec) { Rows = "FlatNo IS NOT NULL" },
        new("payerMap", "PayerMap", "id:s payerKey:s ledgerId:s flatNo:s count:i lastUsed:s" + Rec),
        new("rules", "TagRule", "id:s pattern:s direction:s ledgerId:s flatNo:s priority:i" + Rec),
        new("fds", "FixedDeposit", "id:s bank:s fdNo:s principal:l rate:f startDate:s maturityDate:s status:s ledgerId:s maturityAmount:l kind:s instalment:l" + Rec),
        new("bankAccounts", "BankAccount", "id:s name:s bankName:s accountNo:s ifsc:s ledgerId:s" + Rec),
        new("vendors", "Party", "id:s name:s type:s subType:s address:s gstin:s notes:s" + Rec) { Rows = "FlatNo IS NULL" },
        new("invoices", "Invoice", "id:s kind:s accountId:s headId:s flatNo:s vendorId:s vendor:s date:d reference:s narration:s amount:l status:s paidDate:s paidNote:s paidTxnId:s" + Rec),
    };

    private static readonly Table[] Year =
    {
        new("openingBalances", "OpeningBalance", "id:s ledgerId:s flatNo:s vendorId:s debit:l credit:l" + Rec),
        new("imports", "StatementImport", "id:s fileName:s fileHash:s periodFrom:s periodTo:s openingBal:l closingBal:l totalDr:l totalCr:l newCount:i dupCount:i skippedCount:i by:s at:s bankLedgerId:s" + Rec),
        new("bankTxns", "BankTxn", "id:s fp:s importId:s date:d chqNo:s cod:s reference:s narration:s debit:l credit:l balance:l ledgerId:s flatNo:s tagSource:s vendorId:s suggestedLedgerId:s suggestedFlatNo:s confidence:f reason:s status:s linkedTxnId:s payerKey:s bankLedgerId:s" + Rec),
        new("manualTxns", "ManualTxn", "id:s date:d narration:s amount:l type:s mode:s ledgerId:s flatNo:s vendorId:s bankLedgerId:s" + Rec),
        new("demands", "Demand", "id:s flatNo:s month:s amount:l" + Rec),
        new("flatDues", "FlatDue", "id:s flatNo:s date:d reference:s narration:s amount:l" + Rec),
    };

    // nested lists, kept in their own tables
    // a bank or cash entry shared between several parties
    private static readonly Table Splits = new("splits", "BankTxnSplit", "flatNo:s vendorId:s amount:l");
    private static readonly Table CashSplits = new("splits", "ManualTxnSplit", "flatNo:s vendorId:s amount:l");
    // contacts of every party, flats included
    private static readonly Table Contacts = new("contacts", "VendorContact", "name:s role:s phone:s phone2:s email:s");
    private static readonly Table Attachments = new("attachments", "InvoiceAttachment", "name:s path:s type:s size:l");

    public static bool IsName(string name) => name == "master.json" || System.Text.RegularExpressions.Regex.IsMatch(name, @"^fy-\d{4}-\d{2}\.json$");
    private static string? FyOf(string name) => name == "master.json" ? null : name[3..^5];

    /// <summary>A data set replaces what is stored, so one with a section missing would silently empty it.</summary>
    public static void RequireComplete(string name, JsonObject doc)
    {
        foreach (var t in FyOf(name) == null ? Master : Year)
            if (doc[t.Json] is not JsonArray rows || rows.Any(r => r is not JsonObject))
                throw new InvalidDataException($"{name}: the '{t.Json}' list is missing or damaged; nothing was saved");
        if (FyOf(name) == null && doc["settings"] is not JsonObject)
            throw new InvalidDataException($"{name}: the settings are missing; nothing was saved");
    }

    // ---------- read ----------
    public static async Task<(JsonObject Doc, int Version)?> Read(SqlConnection db, SqlTransaction tx, string name)
    {
        var v = await Sql.Scalar(db, tx, "SELECT Version FROM [Document] WHERE Name=@n", ("@n", name));
        if (v is null) return null;
        var fy = FyOf(name);
        var doc = new JsonObject { ["schema"] = 1 };
        if (fy != null) doc["fy"] = fy;
        foreach (var t in fy == null ? Master : Year)
        {
            var rows = new JsonArray();
            var byId = new Dictionary<string, JsonObject>();
            await foreach (var row in Select(db, tx, t, fy, "Seq")) { var o = ToJson(t, row); rows.Add(o); byId[(string)o["id"]!] = o; }
            doc[t.Json] = rows;
            if (t.Name == "BankTxn") await ReadChildren(db, tx, Splits, "TxnId", fy, byId);
            if (t.Name == "ManualTxn") await ReadChildren(db, tx, CashSplits, "TxnId", fy, byId);
            if (t.Json is "flats" or "vendors") await ReadChildren(db, tx, Contacts, "VendorId", null, byId);
            if (t.Name == "Invoice")
            {
                foreach (var o in byId.Values) o["attachments"] = new JsonArray();
                await ReadChildren(db, tx, Attachments, "InvoiceId", null, byId);
            }
        }
        if (fy == null)
        {
            var settings = new JsonObject();
            await using var cmd = Sql.Command(db, tx, "SELECT [Key],[Value],IsNumber FROM [Setting]");
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                settings[r.GetString(0)] = r.GetBoolean(2) ? JsonNode.Parse(r.GetString(1)) : JsonValue.Create(r.GetString(1));
            doc["settings"] = settings;
        }
        return (doc, (int)v);
    }

    private static async IAsyncEnumerable<Dictionary<string, object?>> Select(SqlConnection db, SqlTransaction tx, Table t, string? fy, string order, string extra = "")
    {
        var cols = string.Join(",", t.Cols.Select(c => $"[{c.Column}]"));
        await using var cmd = Sql.Command(db, tx, $"SELECT {extra}{cols} FROM [{t.Name}]{Where(t, fy)} ORDER BY {order}");
        if (fy != null) cmd.Parameters.AddWithValue("@fy", fy);
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
            yield return Enumerable.Range(0, r.FieldCount).ToDictionary(r.GetName, i => r.IsDBNull(i) ? null : r.GetValue(i));
    }

    private static JsonObject ToJson(Table t, Dictionary<string, object?> row)
    {
        var o = new JsonObject();
        foreach (var (field, column, _) in t.Cols)
        {
            var v = row[column];
            if (v == null) continue;   // an absent field stays absent
            o[field] = v switch
            {
                string s => JsonValue.Create(s),
                int i => JsonValue.Create(i),
                long l => JsonValue.Create(l),
                double d => JsonValue.Create(d),
                bool b => JsonValue.Create(b),
                DateTime d => JsonValue.Create(d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
                _ => throw new InvalidOperationException($"Unexpected type in {t.Name}.{column}"),
            };
        }
        return o;
    }

    private static async Task ReadChildren(SqlConnection db, SqlTransaction tx, Table t, string key, string? fy, Dictionary<string, JsonObject> parents)
    {
        await foreach (var row in Select(db, tx, t, fy, $"[{key}],Seq", $"[{key}],"))
        {
            if (!parents.TryGetValue((string)row[key]!, out var parent)) continue;
            if (parent[t.Json] is not JsonArray list) parent[t.Json] = list = new JsonArray();
            list.Add(ToJson(t, row));
        }
    }

    // ---------- write ----------
    /// <summary>Replaces the stored rows of one data set. Fails on a field it has no column for, so nothing is dropped silently.</summary>
    public static async Task Write(SqlConnection db, SqlTransaction tx, string name, JsonObject doc)
    {
        var fy = FyOf(name);
        var tables = fy == null ? Master : Year;
        var known = tables.Select(t => t.Json).Concat(fy == null ? new[] { "schema", "settings" } : new[] { "schema", "fy" }).ToHashSet();
        foreach (var p in doc) if (!known.Contains(p.Key)) throw new InvalidDataException($"{name}: unknown section '{p.Key}'");
        if (fy != null && (string?)doc["fy"] != fy) throw new InvalidDataException($"{name}: holds year '{doc["fy"]}'");

        // flats and other parties keep their contacts in one table, so that one is replaced once, after both
        var contacts = new List<(JsonObject Row, string? Parent)>();
        foreach (var t in tables)
        {
            var rows = (doc[t.Json] as JsonArray ?? new JsonArray()).Select(n => (Row: n!.AsObject(), Parent: (string?)null)).ToList();
            var child = t.Name == "BankTxn" ? (Splits, "TxnId") : t.Name == "ManualTxn" ? (CashSplits, "TxnId")
                : t.Name == "Invoice" ? (Attachments, "InvoiceId") : t.Json is "flats" or "vendors" ? (Contacts, "VendorId") : ((Table, string)?)null;
            await Replace(db, tx, t, fy, rows, null, child?.Item1.Json);
            if (child is var (ct, key))
            {
                var kids = rows.SelectMany(r => (r.Row[ct.Json] as JsonArray ?? new JsonArray())
                    .Select(n => (Row: n!.AsObject(), Parent: (string?)(string)r.Row["id"]!))).ToList();
                if (ct == Contacts) contacts.AddRange(kids);
                else await Replace(db, tx, ct, fy, kids, key, null);
            }
        }
        if (fy == null) await Replace(db, tx, Contacts, null, contacts, "VendorId", null);
        if (fy != null) return;
        await Sql.Run(db, tx, "DELETE FROM [Setting]");
        foreach (var p in doc["settings"] as JsonObject ?? new JsonObject())
        {
            var isNumber = p.Value!.GetValueKind() == System.Text.Json.JsonValueKind.Number;
            await Sql.Run(db, tx, "INSERT INTO [Setting] ([Key],[Value],IsNumber) VALUES (@k,@v,@n)",
                ("@k", p.Key), ("@v", isNumber ? p.Value.ToJsonString() : (string)p.Value!), ("@n", isNumber));
        }
    }

    private static async Task Replace(SqlConnection db, SqlTransaction tx, Table t, string? fy,
        List<(JsonObject Row, string? Parent)> rows, string? parentKey, string? nested)
    {
        await Sql.Run(db, tx, $"DELETE FROM [{t.Name}]" + Where(t, fy), fy == null ? Array.Empty<(string, object)>() : new[] { ("@fy", (object)fy) });
        var data = new DataTable();
        if (fy != null) data.Columns.Add("Fy", typeof(string));
        if (parentKey != null) data.Columns.Add(parentKey, typeof(string));
        data.Columns.Add("Seq", typeof(int));
        foreach (var (_, column, kind) in t.Cols)
            data.Columns.Add(column, kind switch { 's' => typeof(string), 'i' => typeof(int), 'l' => typeof(long), 'f' => typeof(double), 'b' => typeof(bool), _ => typeof(DateTime) });
        if (t.Json == "flats") { data.Columns.Add("Type", typeof(string)); data.Columns.Add("SubType", typeof(string)); data.Columns.Add("Name", typeof(string)); }
        var sizes = await Sizes(db, tx, t.Name);
        var fields = t.Cols.Select(c => c.Field).ToHashSet();

        var seq = 0;
        foreach (var (row, parent) in rows)
        {
            foreach (var p in row)
                if (!fields.Contains(p.Key) && p.Key != nested) throw new InvalidDataException($"{t.Json}: unknown field '{p.Key}'");
            var r = data.NewRow();
            if (fy != null) r["Fy"] = fy;
            if (parentKey != null) r[parentKey] = parent;
            r["Seq"] = seq++;
            foreach (var (field, column, kind) in t.Cols)
            {
                var v = row[field];
                if (v == null) continue;
                object value = kind switch
                {
                    's' => v.GetValue<string>(),
                    'i' => checked((int)Whole(v)),
                    'l' => Whole(v),
                    'f' => double.Parse(v.ToJsonString(), CultureInfo.InvariantCulture),
                    'b' => v.GetValue<bool>(),
                    _ => DateTime.ParseExact(v.GetValue<string>(), "yyyy-MM-dd", CultureInfo.InvariantCulture),
                };
                if (value is string s && sizes.TryGetValue(column, out var max) && s.Length > max)
                    throw new InvalidDataException($"{t.Json}: '{field}' is longer than {max} characters");
                r[column] = value;
            }
            // what the shared table needs and the list itself does not carry
            if (t.Json == "flats")
            {
                if (r["FlatNo"] == DBNull.Value) r["FlatNo"] = "";
                r["Type"] = "receivable";
                r["SubType"] = "Flat";
                r["Name"] = r["FlatNo"];
            }
            if (t.Json == "vendors")
            {
                if (r["Type"] == DBNull.Value) r["Type"] = "payable";
                if (r["SubType"] == DBNull.Value) r["SubType"] = "Other";
            }
            data.Rows.Add(r);
        }
        using var bulk = new SqlBulkCopy(db, SqlBulkCopyOptions.CheckConstraints, tx) { DestinationTableName = $"[{t.Name}]" };
        foreach (DataColumn c in data.Columns) bulk.ColumnMappings.Add(c.ColumnName, c.ColumnName);
        await bulk.WriteToServerAsync(data);
    }

    private static string Where(Table t, string? fy)
    {
        var all = new[] { fy == null ? null : "Fy=@fy", t.Rows }.Where(x => x != null).ToList();
        return all.Count == 0 ? "" : " WHERE " + string.Join(" AND ", all);
    }

    private static long Whole(JsonNode v) => long.Parse(v.ToJsonString(), NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);

    private static async Task<Dictionary<string, int>> Sizes(SqlConnection db, SqlTransaction tx, string table)
    {
        var sizes = new Dictionary<string, int>();
        await using var cmd = Sql.Command(db, tx, "SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME=@t AND CHARACTER_MAXIMUM_LENGTH > 0");
        cmd.Parameters.AddWithValue("@t", table);
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) sizes[r.GetString(0)] = r.GetInt32(1);
        return sizes;
    }

    // ---------- history ----------
    /// <summary>Keeps the data set as it is after a save; returns the save's number.</summary>
    public static async Task<int> Log(SqlConnection db, SqlTransaction tx, string name, DateTime at, string user, string message, string text) =>
        (int)(await Sql.Scalar(db, tx, "INSERT INTO [SaveLog] (DocName,SavedAt,UserName,Message,Snapshot) VALUES (@d,@a,@u,@m,@s); SELECT CAST(SCOPE_IDENTITY() AS INT)",
            ("@d", name), ("@a", at), ("@u", user), ("@m", message.Length > 1000 ? message[..1000] : message), ("@s", Zip(text))))!;

    public static byte[] Zip(string text)
    {
        var ms = new MemoryStream();
        using (var gz = new GZipStream(ms, CompressionLevel.Optimal)) gz.Write(Encoding.UTF8.GetBytes(text));
        return ms.ToArray();
    }

    public static string Unzip(byte[] data)
    {
        using var gz = new GZipStream(new MemoryStream(data), CompressionMode.Decompress);
        using var reader = new StreamReader(gz, Encoding.UTF8);
        return reader.ReadToEnd();
    }
}

public static class Sql
{
    public static SqlCommand Command(SqlConnection db, SqlTransaction? tx, string sql, params (string, object)[] args)
    {
        var cmd = new SqlCommand(sql, db, tx) { CommandTimeout = 120 };
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        return cmd;
    }
    public static async Task<int> Run(SqlConnection db, SqlTransaction? tx, string sql, params (string, object)[] args)
    {
        await using var cmd = Command(db, tx, sql, args);
        return await cmd.ExecuteNonQueryAsync();
    }
    public static async Task<object?> Scalar(SqlConnection db, SqlTransaction? tx, string sql, params (string, object)[] args)
    {
        await using var cmd = Command(db, tx, sql, args);
        var v = await cmd.ExecuteScalarAsync();
        return v is DBNull ? null : v;
    }
    public static async Task<SqlConnection> Open(string connectionString)
    {
        var db = new SqlConnection(connectionString);
        await db.OpenAsync();
        return db;
    }
}
