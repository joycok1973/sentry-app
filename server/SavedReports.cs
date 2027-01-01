using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

public record ReportBody(string Title, string Fy, string[][] Rows);

/// <summary>
/// A ledger, trial balance, income and expenditure or balance sheet as it stood when saved: the rows of its table, the heading first.
/// Never edited: later entries do not change it. Flat dues have their own tables (<see cref="DuesReports"/>).
/// </summary>
public static class SavedReports
{
    private const string Upgrade = @"IF OBJECT_ID('[SavedReport]') IS NULL CREATE TABLE [SavedReport] (Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  Title NVARCHAR(400) NOT NULL, Fy NVARCHAR(7) NOT NULL, SavedAt NVARCHAR(30) NOT NULL, SavedBy NVARCHAR(100) NOT NULL,
  Data NVARCHAR(MAX) NOT NULL, Deleted BIT NOT NULL DEFAULT 0);";

    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);
    private static readonly SemaphoreSlim One = new(1);

    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await One.WaitAsync();
        try { await Sql.Run(db, null, Upgrade); Ready[db.Database] = true; }
        finally { One.Release(); }
    }

    /// <summary>The saved reports, latest first, without their rows.</summary>
    public static async Task<JsonArray> List(SqlConnection db, SqlTransaction? tx = null, int only = 0)
    {
        var list = new JsonArray();
        await using var cmd = Sql.Command(db, tx, "SELECT Id,Title,Fy,SavedAt,SavedBy FROM [SavedReport] WHERE Deleted=0 AND (@id=0 OR Id=@id) ORDER BY SavedAt DESC, Id DESC", ("@id", only));
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
            list.Add((JsonNode)new JsonObject { ["id"] = r.GetInt32(0), ["title"] = r.GetString(1), ["fy"] = r.GetString(2), ["savedAt"] = r.GetString(3), ["savedBy"] = r.GetString(4) });
        return list;
    }

    /// <summary>One report with its rows, or null.</summary>
    public static async Task<JsonObject?> Get(SqlConnection db, int id, SqlTransaction? tx = null)
    {
        if (id <= 0 || (await List(db, tx, id)).FirstOrDefault() is not JsonObject head) return null;
        var report = (JsonObject)head.DeepClone();
        report["rows"] = JsonNode.Parse((string)(await Sql.Scalar(db, tx, "SELECT Data FROM [SavedReport] WHERE Id=@id", ("@id", id)))!);
        return report;
    }

    public static async Task<int> Save(SqlConnection db, string user, ReportBody b)
    {
        Check(b);
        await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
        var id = await Insert(db, tx, b, DateTime.UtcNow.ToString("o"), user);
        await tx.CommitAsync();
        await History.Event(db, user, "Saved report", "Added", b.Title);
        return id;
    }

    /// <summary>Taken off the list; it stays in the database.</summary>
    public static async Task<bool> Delete(SqlConnection db, string user, int id)
    {
        var title = (string?)await Sql.Scalar(db, null, "UPDATE [SavedReport] SET Deleted=1 OUTPUT inserted.Title WHERE Id=@id AND Deleted=0", ("@id", id));
        if (title != null) await History.Event(db, user, "Saved report", "Deleted", title);
        return title != null;
    }

    /// <summary>Puts back the reports of a backup that are not here. None is changed or removed, and a deleted one stays deleted.</summary>
    public static async Task Restore(SqlConnection db, SqlTransaction tx, JsonArray reports)
    {
        foreach (var report in reports.OfType<JsonObject>())
        {
            var b = new ReportBody((string?)report["title"] ?? "", (string?)report["fy"] ?? "", report["rows"].Deserialize<string[][]>() ?? []);
            Check(b);
            string at = (string?)report["savedAt"] ?? "", by = (string?)report["savedBy"] ?? "";
            if (await Sql.Scalar(db, tx, "SELECT TOP 1 Id FROM [SavedReport] WHERE SavedAt=@a AND SavedBy=@b", ("@a", at), ("@b", by)) == null)
                await Insert(db, tx, b, at, by);
        }
    }

    private static void Check(ReportBody b)
    {
        if (string.IsNullOrWhiteSpace(b.Title) || b.Title.Length > 400 || b.Fy is not { Length: 7 } || b.Rows is not { Length: > 0 and <= 20000 }
            || b.Rows.Any(r => r is not { Length: > 0 and <= 20 } || r.Any(c => c == null || c.Length > 4000)))
            throw new InvalidDataException("This report cannot be saved");
    }

    private static async Task<int> Insert(SqlConnection db, SqlTransaction tx, ReportBody b, string at, string by) =>
        (int)(await Sql.Scalar(db, tx, "INSERT INTO [SavedReport] (Title,Fy,SavedAt,SavedBy,Data) OUTPUT inserted.Id VALUES (@t,@f,@a,@b,@d)",
            ("@t", b.Title), ("@f", b.Fy), ("@a", at), ("@b", by), ("@d", JsonSerializer.Serialize(b.Rows))))!;
}
