using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

public record AccessEvent(string? Event, string? Screen, string? Detail, long Ago);
public record AccessBody(AccessEvent[]? Events);

/// <summary>
/// Who signed in and out, which screens they opened and what they filtered by. Only ever added to: nothing in the app
/// changes or removes a line, and only an admin can read them.
/// </summary>
public static class AccessLog
{
    private const string Upgrade = @"IF OBJECT_ID('[AccessLog]') IS NULL CREATE TABLE [AccessLog] (Id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  At NVARCHAR(30) NOT NULL, UserName NVARCHAR(100) NOT NULL, [Event] NVARCHAR(20) NOT NULL, Screen NVARCHAR(100) NOT NULL,
  Detail NVARCHAR(500) NOT NULL, Address NVARCHAR(60) NOT NULL);";

    /// <summary>What the app may report. A wrong password is recorded by the server itself, never on the app's word.</summary>
    private static readonly string[] FromApp = { "Signed in", "Signed out", "Exit", "Screen", "Filter" };

    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);
    private static readonly SemaphoreSlim One = new(1);

    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await One.WaitAsync();
        try { await Sql.Run(db, null, Upgrade); Ready[db.Database] = true; }
        finally { One.Release(); }
    }

    private static string Cut(string? s, int max) => (s ?? "").Trim() is var t && t.Length > max ? t[..max] : (s ?? "").Trim();

    public static Task Add(SqlConnection db, string user, string what, string screen, string detail, string address, DateTime at) =>
        Sql.Run(db, null, "INSERT INTO [AccessLog] (At,UserName,[Event],Screen,Detail,Address) VALUES (@a,@u,@e,@s,@d,@i)",
            ("@a", at.ToString("o")), ("@u", Cut(user, 100)), ("@e", what), ("@s", Cut(screen, 100)), ("@d", Cut(detail, 500)), ("@i", Cut(address, 60)));

    /// <summary>
    /// A wrong or refused sign-in. It is listed only under a name that exists, so that a password typed into the
    /// username box by mistake is never written down.
    /// </summary>
    public static async Task Failed(SqlConnection db, string typed, string address)
    {
        var name = typed.Length > 100 ? null : (string?)await Sql.Scalar(db, null, "SELECT UserName FROM [AppUser] WHERE UserName=@u", ("@u", typed));
        await Add(db, name ?? "(unknown name)", "Sign-in failed", "", "", address, DateTime.UtcNow);
    }

    /// <summary>What the app saw. The user is the signed-in one, and each time is the server's, less how long it waited to be sent.</summary>
    public static async Task Report(SqlConnection db, string user, string address, AccessBody body)
    {
        var now = DateTime.UtcNow;
        foreach (var e in (body.Events ?? []).Take(200))
            if (e?.Event is { } what && FromApp.Contains(what))
                await Add(db, user, what, e.Screen ?? "", e.Detail ?? "", address, now.AddMilliseconds(-Math.Clamp(e.Ago, 0, 86_400_000)));
    }

    /// <summary>A page of lines, latest first. `before` is the id to continue below; `from` and `to` are UTC times.</summary>
    public static async Task<JsonObject> List(SqlConnection db, long before, int take, string? user, string? what, string? from, string? to)
    {
        take = Math.Clamp(take, 1, 500);
        var rows = new JsonArray();
        await using (var cmd = Sql.Command(db, null,
            $"SELECT TOP {take + 1} Id,At,UserName,[Event],Screen,Detail,Address FROM [AccessLog] WHERE (@b=0 OR Id<@b) AND (@u='' OR UserName=@u) AND (@e='' OR [Event]=@e) AND (@f='' OR At>=@f) AND (@t='' OR At<@t) ORDER BY Id DESC",
            ("@b", before), ("@u", user ?? ""), ("@e", what ?? ""), ("@f", from ?? ""), ("@t", to ?? "")))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync())
                rows.Add((JsonNode)new JsonObject
                {
                    ["id"] = r.GetInt64(0), ["at"] = r.GetString(1), ["user"] = r.GetString(2), ["event"] = r.GetString(3),
                    ["screen"] = r.GetString(4), ["detail"] = r.GetString(5), ["address"] = r.GetString(6),
                });
        var more = rows.Count > take;
        if (more) rows.RemoveAt(take);
        var users = new JsonArray();
        await using (var cmd = Sql.Command(db, null, "SELECT DISTINCT UserName FROM [AccessLog] ORDER BY UserName"))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) users.Add((JsonNode)r.GetString(0));
        return new JsonObject { ["rows"] = rows, ["more"] = more, ["users"] = users };
    }
}
