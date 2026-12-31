using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

public record DuesRow(string FlatNo, string? Owner, long Billed, long Paid, long Due, decimal MonthsDue);
public record DuesBody(string AsOn, string Fy, DuesRow[] Rows);

/// <summary>Flat-wise outstanding as it stood when saved. Never edited: later entries do not change it. Money is in paise.</summary>
public static class DuesReports
{
    private const string Upgrade = @"SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID('[DuesReport]') IS NULL CREATE TABLE [DuesReport] (Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY, AsOn NVARCHAR(10) NOT NULL,
  Fy NVARCHAR(7) NOT NULL, SavedAt NVARCHAR(30) NOT NULL, SavedBy NVARCHAR(100) NOT NULL, Deleted BIT NOT NULL DEFAULT 0);
IF OBJECT_ID('[DuesReportRow]') IS NULL CREATE TABLE [DuesReportRow] (ReportId INT NOT NULL REFERENCES [DuesReport](Id), Seq INT NOT NULL,
  FlatNo NVARCHAR(100) NOT NULL, Owner NVARCHAR(400) NOT NULL, Billed BIGINT NOT NULL, Paid BIGINT NOT NULL, Due BIGINT NOT NULL,
  MonthsDue DECIMAL(9,2) NOT NULL, PRIMARY KEY (ReportId, Seq));
COMMIT;";

    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);
    private static readonly SemaphoreSlim One = new(1);

    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await One.WaitAsync();
        try { await Sql.Run(db, null, Upgrade); Ready[db.Database] = true; }
        finally { One.Release(); }
    }

    /// <summary>The saved reports, newest date first, with their totals but not their rows.</summary>
    public static async Task<JsonArray> List(SqlConnection db, SqlTransaction? tx = null, int? only = null)
    {
        var list = new JsonArray();
        await using var cmd = Sql.Command(db, tx, @"SELECT h.Id,h.AsOn,h.Fy,h.SavedAt,h.SavedBy,COUNT(r.Seq),
 SUM(CASE WHEN r.Due>0 THEN 1 ELSE 0 END), COALESCE(SUM(CASE WHEN r.Due>0 THEN r.Due END),0), COALESCE(SUM(CASE WHEN r.Due<0 THEN -r.Due END),0)
 FROM [DuesReport] h LEFT JOIN [DuesReportRow] r ON r.ReportId=h.Id
 WHERE h.Deleted=0 AND (@id=0 OR h.Id=@id) GROUP BY h.Id,h.AsOn,h.Fy,h.SavedAt,h.SavedBy ORDER BY h.AsOn DESC, h.Id DESC", ("@id", only ?? 0));
        await using var rd = await cmd.ExecuteReaderAsync();
        while (await rd.ReadAsync())
            list.Add((JsonNode)new JsonObject
            {
                ["id"] = rd.GetInt32(0), ["asOn"] = rd.GetString(1), ["fy"] = rd.GetString(2), ["savedAt"] = rd.GetString(3), ["savedBy"] = rd.GetString(4),
                ["flats"] = rd.GetInt32(5), ["owing"] = rd.IsDBNull(6) ? 0 : rd.GetInt32(6), ["due"] = rd.GetInt64(7), ["advance"] = rd.GetInt64(8),
            });
        return list;
    }

    /// <summary>One report with its flats, or null.</summary>
    public static async Task<JsonObject?> Get(SqlConnection db, int id, SqlTransaction? tx = null)
    {
        if ((await List(db, tx, id)).FirstOrDefault() is not JsonObject head || id <= 0) return null;
        var report = (JsonObject)head.DeepClone();
        var rows = new JsonArray();
        await using var cmd = Sql.Command(db, tx, "SELECT FlatNo,Owner,Billed,Paid,Due,MonthsDue FROM [DuesReportRow] WHERE ReportId=@id ORDER BY Seq", ("@id", id));
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
            rows.Add((JsonNode)new JsonObject
            {
                ["flatNo"] = r.GetString(0), ["owner"] = r.GetString(1), ["billed"] = r.GetInt64(2),
                ["paid"] = r.GetInt64(3), ["due"] = r.GetInt64(4), ["monthsDue"] = r.GetDecimal(5),
            });
        report["rows"] = rows;
        return report;
    }

    public static async Task<int> Save(SqlConnection db, string user, DuesBody b)
    {
        Check(b);
        await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
        var id = await Insert(db, tx, b, DateTime.UtcNow.ToString("o"), user, false);
        await tx.CommitAsync();
        await History.Event(db, user, "Dues report", "Added", $"Flat dues as on {b.AsOn}");
        return id;
    }

    /// <summary>Taken off the list; the rows stay in the database.</summary>
    public static async Task<bool> Delete(SqlConnection db, string user, int id)
    {
        var asOn = (string?)await Sql.Scalar(db, null, "UPDATE [DuesReport] SET Deleted=1 OUTPUT inserted.AsOn WHERE Id=@id AND Deleted=0", ("@id", id));
        if (asOn != null) await History.Event(db, user, "Dues report", "Deleted", $"Flat dues as on {asOn}");
        return asOn != null;
    }

    /// <summary>Puts back the reports of a backup that are not here. None is changed or removed, and a deleted one stays deleted.</summary>
    public static async Task Restore(SqlConnection db, SqlTransaction tx, JsonArray reports)
    {
        foreach (var report in reports.OfType<JsonObject>())
        {
            var rows = (report["rows"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().Select(r => new DuesRow(
                (string?)r["flatNo"] ?? "", (string?)r["owner"], (long?)r["billed"] ?? 0, (long?)r["paid"] ?? 0, (long?)r["due"] ?? 0,
                (decimal?)r["monthsDue"] ?? 0)).ToArray();
            var b = new DuesBody((string?)report["asOn"] ?? "", (string?)report["fy"] ?? "", rows);
            Check(b);
            string at = (string?)report["savedAt"] ?? "", by = (string?)report["savedBy"] ?? "";
            if (await Sql.Scalar(db, tx, "SELECT TOP 1 Id FROM [DuesReport] WHERE SavedAt=@a AND SavedBy=@b", ("@a", at), ("@b", by)) == null)
                await Insert(db, tx, b, at, by, false);
        }
    }

    private static void Check(DuesBody b)
    {
        if (!DateOnly.TryParseExact(b.AsOn, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)
            || b.Fy is not { Length: 7 } || b.Rows is not { Length: > 0 and <= 5000 }
            || b.Rows.Any(r => r == null || string.IsNullOrEmpty(r.FlatNo) || r.FlatNo.Length > 100 || r.Owner?.Length > 400 || Math.Abs(r.MonthsDue) > 999999))
            throw new InvalidDataException("This report cannot be saved");
    }

    private static async Task<int> Insert(SqlConnection db, SqlTransaction tx, DuesBody b, string at, string by, bool deleted)
    {
        var id = (int)(await Sql.Scalar(db, tx, "INSERT INTO [DuesReport] (AsOn,Fy,SavedAt,SavedBy,Deleted) OUTPUT inserted.Id VALUES (@o,@f,@a,@b,@d)",
            ("@o", b.AsOn), ("@f", b.Fy), ("@a", at), ("@b", by), ("@d", deleted)))!;
        for (var i = 0; i < b.Rows.Length; i++)
        {
            var r = b.Rows[i];
            await Sql.Run(db, tx, "INSERT INTO [DuesReportRow] (ReportId,Seq,FlatNo,Owner,Billed,Paid,Due,MonthsDue) VALUES (@id,@s,@f,@o,@b,@p,@d,@m)",
                ("@id", id), ("@s", i), ("@f", r.FlatNo), ("@o", r.Owner ?? ""), ("@b", r.Billed), ("@p", r.Paid), ("@d", r.Due), ("@m", r.MonthsDue));
        }
        return id;
    }
}
