using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.SqlClient;

public sealed record SignedIn(string User, string Role);

public static class Auth
{
    private static readonly Dictionary<string, (int Count, DateTime Until)> Attempts = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Counts a sign-in try before the password is looked at, so tries sent all at once cannot slip past. Five wrong
    /// ones from one address lock that name, for that address only, until five minutes after the last of them.
    /// </summary>
    public static bool MayTry(string key, DateTime now)
    {
        lock (Attempts)
        {
            if (Attempts.Count > 1000)
                foreach (var old in Attempts.Where(a => a.Value.Until <= now).Select(a => a.Key).ToList()) Attempts.Remove(old);
            var count = Attempts.TryGetValue(key, out var a0) && a0.Until > now ? a0.Count : 0;
            if (count >= 5) return false;
            Attempts[key] = (count + 1, now.AddMinutes(5));
            return true;
        }
    }

    /// <summary>A right password clears the count of tries.</summary>
    public static void Passed(string key) { lock (Attempts) Attempts.Remove(key); }

    private static byte[] TokenHash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    public static async Task SaveUser(SqlConnection db, string user, string password, string role)
    {
        if (password.Length == 0) throw new ArgumentException("Type a password");
        if (password.Length > 100) throw new ArgumentException("The password can be at most 100 characters");
        var args = new (string, object)[] { ("@u", user), ("@p", password), ("@r", role) };
        if (await Sql.Run(db, null, "UPDATE [AppUser] SET [Password]=@p, Role=@r WHERE UserName=@u", args) == 0)
            await Sql.Run(db, null, "INSERT INTO [AppUser] (UserName,[Password],Role) VALUES (@u,@p,@r)", args);
        await Sql.Run(db, null, "DELETE FROM [Session] WHERE UserName=@u", ("@u", user));   // a new password signs out old devices
    }

    /// <summary>Returns a session token, or null for a wrong name/password or a temporarily locked name.</summary>
    public static async Task<(string Token, SignedIn Who)?> Login(SqlConnection db, string user, string password, string prefix, string caller)
    {
        if (user.Length > 100) return null;
        string? name = null, stored = null, role = null;
        await using (var cmd = Sql.Command(db, null, "SELECT UserName,[Password],Role FROM [AppUser] WHERE UserName=@u", ("@u", user)))
        await using (var r = await cmd.ExecuteReaderAsync())
            if (await r.ReadAsync()) { name = r.GetString(0); stored = r.IsDBNull(1) ? null : r.GetString(1); role = r.GetString(2); }
        // counted on the stored name: SQL may treat many typed spellings as that one name, and they must share the count.
        // The same name in another association is another person.
        var key = $"{db.Database}/{(name ?? user).Normalize(NormalizationForm.FormKC).Trim()}/{caller}";
        if (!MayTry(key, DateTime.UtcNow)) return null;
        // upper and lower case are the same, in the password as in the name
        if (name == null) return null;
        // no password yet: someone who registered and was approved, signing in for the first time
        if (string.IsNullOrEmpty(stored) ? !await Owners.FirstSignIn(db, name, password) : !string.Equals(stored, password, StringComparison.OrdinalIgnoreCase)) return null;
        var who = new SignedIn(name!, role!);
        lock (Attempts) Attempts.Remove(key);
        var token = prefix + "." + Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        await Sql.Run(db, null, "DELETE FROM [Session] WHERE ExpiresAt < @n", ("@n", DateTime.UtcNow));
        await Sql.Run(db, null, "INSERT INTO [Session] (TokenHash,UserName,ExpiresAt) VALUES (@t,@u,@e)",
            ("@t", TokenHash(token)), ("@u", who.User), ("@e", DateTime.UtcNow.AddDays(90)));
        return (token, who);
    }

    public static async Task<SignedIn?> Check(SqlConnection db, HttpRequest request)
    {
        var header = request.Headers.Authorization.ToString();
        if (!header.StartsWith("Bearer ")) return null;
        await using var cmd = Sql.Command(db, null,
            "SELECT u.UserName,u.Role FROM [Session] s JOIN [AppUser] u ON u.UserName=s.UserName WHERE s.TokenHash=@t AND s.ExpiresAt > @n",
            ("@t", TokenHash(header[7..])), ("@n", DateTime.UtcNow));
        await using var r = await cmd.ExecuteReaderAsync();
        return await r.ReadAsync() ? new SignedIn(r.GetString(0), r.GetString(1)) : null;
    }

    public static Task Logout(SqlConnection db, HttpRequest request) =>
        Sql.Run(db, null, "DELETE FROM [Session] WHERE TokenHash=@t", ("@t", TokenHash(request.Headers.Authorization.ToString().Replace("Bearer ", ""))));
}
