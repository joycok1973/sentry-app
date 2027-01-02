using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

/// <summary>
/// Which payment paid which bill of a flat, as the office matched them. A payment does not say which months it is for,
/// so a bill's status comes only from this. Kept in a table of its own, beside the books, which it never changes.
/// </summary>
public static class BillMatches
{
    public static Task Ensure(SqlConnection db) => Sql.Run(db, null, @"
IF OBJECT_ID('[BillMatch]') IS NULL CREATE TABLE [BillMatch] (FlatNo NVARCHAR(30) NOT NULL, PayKey NVARCHAR(200) NOT NULL,
  BillKey NVARCHAR(200) NOT NULL, Amount BIGINT NOT NULL, SetBy NVARCHAR(100) NOT NULL, SetAt DATETIME2 NOT NULL,
  PRIMARY KEY (FlatNo, PayKey, BillKey));");

    public static async Task<List<Match>> List(SqlConnection db)
    {
        await using var cmd = Sql.Command(db, null, "SELECT FlatNo,PayKey,BillKey,Amount FROM [BillMatch]");
        await using var r = await cmd.ExecuteReaderAsync();
        var list = new List<Match>();
        while (await r.ReadAsync()) list.Add(new Match(r.GetString(0), r.GetString(1), r.GetString(2), r.GetInt64(3)));
        return list;
    }

    /// <summary>The matches of some flats, as a flat owner is sent them: what was matched, not who did it.</summary>
    public static async Task<JsonArray> Of(SqlConnection db, string[] flats)
    {
        var mine = new HashSet<string>(flats, StringComparer.Ordinal);
        return new JsonArray((await List(db)).Where(m => mine.Contains(m.FlatNo))
            .Select(m => (JsonNode)new JsonObject { ["flatNo"] = m.FlatNo, ["payKey"] = m.PayKey, ["billKey"] = m.BillKey, ["amount"] = m.Amount }).ToArray());
    }

    /// <summary>Replaces all the matches of one flat, together or not at all.</summary>
    public static async Task Save(SqlConnection db, string user, string flat, Match[] matches)
    {
        if (flat is not { Length: > 0 and <= 30 } || matches.Length > 2000 || matches.Any(m => m.Amount <= 0
                || m.PayKey is not { Length: > 0 and <= 200 } || m.BillKey is not { Length: > 0 and <= 200 }))
            throw new InvalidDataException("That matching could not be saved");
        await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
        await Sql.Run(db, tx, "DELETE FROM [BillMatch] WHERE FlatNo=@f", ("@f", flat));
        foreach (var m in matches.GroupBy(m => (m.PayKey, m.BillKey)))
            await Sql.Run(db, tx, "INSERT INTO [BillMatch] (FlatNo,PayKey,BillKey,Amount,SetBy,SetAt) VALUES (@f,@p,@b,@a,@u,@t)",
                ("@f", flat), ("@p", m.Key.PayKey), ("@b", m.Key.BillKey), ("@a", m.Sum(x => x.Amount)), ("@u", user), ("@t", DateTime.UtcNow));
        await tx.CommitAsync();
    }
}

public record Match(string FlatNo, string PayKey, string BillKey, long Amount);
public record MatchesBody(string Flat, Match[] Matches);
