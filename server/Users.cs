using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

/// <summary>The users of one association, managed by its admins. Passwords are never sent back.</summary>
public static class Users
{
    private static readonly string[] Roles = { "admin", "write", "read" };

    public static async Task<List<object>> List(SqlConnection db)
    {
        await using var cmd = Sql.Command(db, null, "SELECT UserName,Role FROM [AppUser] ORDER BY UserName");
        await using var r = await cmd.ExecuteReaderAsync();
        var list = new List<object>();
        while (await r.ReadAsync()) list.Add(new { user = r.GetString(0), role = r.GetString(1) });
        return list;
    }

    private static async Task<string?> Find(SqlConnection db, string name) =>
        (string?)await Sql.Scalar(db, null, "SELECT UserName FROM [AppUser] WHERE UserName=@u", ("@u", name));

    private static void CheckRole(string role)
    {
        if (!Roles.Contains(role)) throw new InvalidDataException("Choose a role");
    }

    public static async Task Add(SqlConnection db, string name, string password, string role)
    {
        name = name.Trim();
        if (!Regex.IsMatch(name, @"^[A-Za-z0-9._@ -]{1,100}$")) throw new InvalidDataException("Use letters, digits, spaces and . _ - @ in the username");
        if (password.Length is 0 or > 100) throw new InvalidDataException("Enter a password of up to 100 characters");
        CheckRole(role);
        if (await Owners.Taken(db, name)) throw new InvalidDataException($"{name} already exists");
        await Auth.SaveUser(db, name, password, role);
    }

    /// <summary>An empty password keeps the current one. Admins cannot change their own role, so one admin always remains.</summary>
    public static async Task Change(SqlConnection db, SignedIn who, string name, string password, string role)
    {
        CheckRole(role);
        var user = await Find(db, name) ?? throw new InvalidDataException("That user no longer exists");
        if (role != who.Role && string.Equals(user, who.User, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("You cannot change your own role");
        if (password.Length > 100) throw new InvalidDataException("The password can be at most 100 characters");
        if (password.Length > 0) await Auth.SaveUser(db, user, password, role);   // also signs that user out
        else await Sql.Run(db, null, "UPDATE [AppUser] SET Role=@r WHERE UserName=@u", ("@r", role), ("@u", user));
        if (password.Length > 0) await Owners.Remove(db, user);   // a registration not yet used is over
    }

    public static async Task Remove(SqlConnection db, SignedIn who, string name)
    {
        if (string.Equals(name, who.User, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("You cannot remove yourself");
        await Sql.Run(db, null, "DELETE FROM [AppUser] WHERE UserName=@u", ("@u", name));   // sessions go with it
        await Owners.Remove(db, name);
    }
}
