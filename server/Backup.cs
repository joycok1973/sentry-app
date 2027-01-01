using System.Data;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

/// <summary>One file holding an association's books and attached files. Users and passwords are not in it.</summary>
public static class Backup
{
    private const string Format = "apartment-accounts-backup";

    public static async Task<JsonObject> Take(SqlConnection db, string code)
    {
        await using var tx = (SqlTransaction)await db.BeginTransactionAsync(IsolationLevel.Serializable);
        var docs = new JsonObject();
        foreach (var name in await Names(db, tx))
            if (await Documents.Read(db, tx, name) is var (doc, _)) docs[name] = doc;
        var files = new JsonObject();
        await using (var cmd = Sql.Command(db, tx, "SELECT Path,Content FROM [StoredFile]"))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) files[r.GetString(0)] = Convert.ToBase64String((byte[])r[1]);
        var reports = new JsonArray();
        foreach (var head in await DuesReports.List(db, tx))
            reports.Add((JsonNode?)await DuesReports.Get(db, (int)head!["id"]!, tx));
        var saved = new JsonArray();
        foreach (var head in await SavedReports.List(db, tx))
            saved.Add((JsonNode?)await SavedReports.Get(db, (int)head!["id"]!, tx));
        return new JsonObject
        {
            ["format"] = Format, ["version"] = 1, ["code"] = code, ["takenAt"] = DateTime.UtcNow.ToString("o"),
            ["docs"] = docs, ["files"] = files, ["duesReports"] = reports, ["savedReports"] = saved,
        };
    }

    /// <summary>Puts the books back as the backup has them, all or nothing. Each data set gets a new version and a History line.</summary>
    public static async Task Restore(SqlConnection db, string code, string user, JsonObject backup)
    {
        try
        {
            if ((string?)backup["format"] != Format || (int?)backup["version"] != 1
                || backup["docs"] is not JsonObject docs || docs["master.json"] is not JsonObject || backup["files"] is not JsonObject files)
                throw new InvalidDataException("This is not a backup file of this app");
            if ((string?)backup["code"] != code) throw new InvalidDataException($"This backup belongs to {backup["code"]}, not {code}");
            var message = $"Restored backup taken {(string?)backup["takenAt"]}";

            await using var tx = (SqlTransaction)await db.BeginTransactionAsync(IsolationLevel.Serializable);
            if (await Sql.Scalar(db, tx, "SELECT TOP 1 Fy FROM [FinYear] WITH (HOLDLOCK) WHERE Status='closed'") is string closed)
                throw new InvalidDataException($"{closed} is closed. Reopen closed years before restoring, so they are not changed by accident");
            var existing = await Names(db, tx);
            foreach (var name in existing.Union(docs.Select(d => d.Key)).ToList())
            {
                if (!Documents.IsName(name)) throw new InvalidDataException($"Unknown data set '{name}' in the backup");
                // a year started after the backup was taken goes back to being empty
                if (docs.ContainsKey(name) && docs[name] is not JsonObject) throw new InvalidDataException($"The backup of {name} is damaged");
                // a backup taken before there were vendors keeps the present vendor list
                if (name == "master.json" && docs[name] is JsonObject old && !old.ContainsKey("vendors"))
                    old["vendors"] = (await Documents.Read(db, tx, name))?.Doc["vendors"]?.DeepClone() ?? new JsonArray();
                // and one taken when a vendor had a single contact has it moved to the contact list
                if (name == "master.json" && docs[name]?["vendors"] is JsonArray vendors)
                    foreach (var vendor in vendors.OfType<JsonObject>())
                        if (vendor.ContainsKey("contactPerson") || vendor.ContainsKey("phone") || vendor.ContainsKey("email"))
                        {
                            var contact = new JsonObject();
                            foreach (var (was, now) in new[] { ("contactPerson", "name"), ("phone", "phone"), ("email", "email") })
                                if (vendor[was] is { } value) contact[now] = value.DeepClone();
                            foreach (var was in new[] { "contactPerson", "phone", "email" }) vendor.Remove(was);
                            vendor["contacts"] = new JsonArray(contact);
                        }
                if (docs[name] is JsonObject saved) Documents.RequireComplete(name, saved);
                var doc = docs[name] as JsonObject ?? new JsonObject { ["schema"] = 1, ["fy"] = name[3..^5] };
                if (existing.Contains(name)) await Sql.Run(db, tx, "UPDATE [Document] SET Version=Version+1 WHERE Name=@n", ("@n", name));
                else await Sql.Run(db, tx, "INSERT INTO [Document] (Name,Version) VALUES (@n,1)", ("@n", name));
                var before = (await Documents.Read(db, tx, name))?.Doc;
                // a setting added after the backup was taken keeps its present value instead of being lost
                if (doc["settings"] is JsonObject settings && before?["settings"] is JsonObject present)
                    foreach (var (key, value) in present)
                        if (!settings.ContainsKey(key)) settings[key] = value?.DeepClone();
                await Documents.Write(db, tx, name, doc);
                if (name != "master.json") await Years.Insert(db, tx, name[3..^5]);
                var at = DateTime.UtcNow;
                var save = await Documents.Log(db, tx, name, at, user, message, doc.ToJsonString());
                await History.Saved(db, tx, save, name, at, user, before, (await Documents.Read(db, tx, name))!.Value.Doc);
            }
            // files attached later are left in place, so History can still open them
            foreach (var (path, content) in files)
            {
                if (!path.StartsWith("attachments/") || path.Contains("..") || path.Length > 400) throw new InvalidDataException("Bad file name in the backup");
                await Sql.Run(db, tx, "DELETE FROM [StoredFile] WHERE Path=@p", ("@p", path));
                await Sql.Run(db, tx, "INSERT INTO [StoredFile] (Path,Content) VALUES (@p,@c)", ("@p", path), ("@c", Convert.FromBase64String((string)content!)));
            }
            if (backup["duesReports"] is JsonArray reports) await DuesReports.Restore(db, tx, reports);
            if (backup["savedReports"] is JsonArray others) await SavedReports.Restore(db, tx, others);
            await tx.CommitAsync();
        }
        catch (Exception e) when (e is InvalidOperationException or FormatException or OverflowException or KeyNotFoundException or ArgumentException or System.Text.Json.JsonException or SqlException)
        {
            throw new InvalidDataException("The backup file is damaged; nothing was changed. " + e.Message);
        }
    }

    private static async Task<List<string>> Names(SqlConnection db, SqlTransaction tx)
    {
        var names = new List<string>();
        await using var cmd = Sql.Command(db, tx, "SELECT Name FROM [Document]");
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) names.Add(r.GetString(0));
        return names;
    }
}
