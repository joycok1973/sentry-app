using System.Data;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = args.Length > 0 && !args[0].StartsWith('-') ? Array.Empty<string>() : args });
builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true);
string Connection() => builder.Configuration.GetConnectionString("Accounts")
    ?? throw new InvalidOperationException("No database configured. Run the setup command first (see README).");

var tenants = new Tenants(Connection, builder.Configuration["PlatformDatabase"] ?? "AccountsPlatform");

if (args.Length > 0 && !args[0].StartsWith('-'))
{
    try { await Setup.Run(args, builder.Environment.ContentRootPath, Connection, tenants); }
    catch (Exception e) { Console.Error.WriteLine("Failed: " + e.Message); Environment.ExitCode = 1; }
    return;
}

Connection();   // fail at start, not at the first request
var app = builder.Build();
// Only the released version of the app may use the API. "npm run release" writes the number; it is read on each
// request, so a new release takes over without restarting the server.
var versionFile = Path.Combine(app.Environment.ContentRootPath, "wwwroot", "version.json");
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api") && File.Exists(versionFile))
    {
        var required = (string?)JsonNode.Parse(await File.ReadAllTextAsync(versionFile))?["version"];
        var sent = context.Request.Headers["X-App-Version"].ToString();
        if (required != null && sent != required && !(app.Environment.IsDevelopment() && sent.EndsWith("-dev")))
        {
            context.Response.StatusCode = StatusCodes.Status426UpgradeRequired;
            await context.Response.WriteAsJsonAsync(new { version = required });
            return;
        }
    }
    await next(context);
});

app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    ServeUnknownFileTypes = true,   // .webmanifest and .mjs
    OnPrepareResponse = c => { if (c.File.Name.EndsWith(".mjs")) c.Context.Response.ContentType = "text/javascript"; },
});

// a token starts with the association's code, which picks the database; the session must exist in that one
static string Prefix(HttpRequest r) => r.Headers.Authorization.ToString().Replace("Bearer ", "").Split('.')[0];

static string Caller(HttpContext http) => http.Connection.RemoteIpAddress?.ToString() ?? "";

// every route below except login needs a signed-in user; writing needs a role other than "read"
async Task<IResult> As(HttpRequest request, bool write, Func<SqlConnection, SignedIn, Task<IResult>> work)
{
    var tenant = await tenants.Find(Prefix(request));
    if (tenant == null) return Results.StatusCode(401);
    await using var db = await tenants.Open(tenant);
    var who = await Auth.Check(db, request);
    if (who == null) return Results.StatusCode(401);
    if (write && who.Role == "read") return Results.StatusCode(403);
    try { return await work(db, who); }
    catch (InvalidDataException e) { return Results.BadRequest(new { error = e.Message }); }
}

app.MapPost("/api/login", async (LoginBody b, HttpContext http) =>
{
    var tenant = await tenants.Find(b.Code ?? "");
    if (tenant == null) return Results.StatusCode(401);
    await using var db = await tenants.Open(tenant);
    // a name that is not a staff user's may be a flat owner's
    if (await Sql.Scalar(db, null, "SELECT UserName FROM [AppUser] WHERE UserName=@u", ("@u", b.User.Trim())) == null
        && await Owners.Login(db, b.User.Trim(), b.Password, tenant.Code, Caller(http)) is var (owner, ownerToken))
    {
        if (ownerToken == null) return Results.Ok(new { pending = true });
        await AccessLog.Add(db, owner, "Signed in", "", "flat owner", Caller(http), DateTime.UtcNow);
        return Results.Ok(new { token = ownerToken, user = owner, role = "owner", code = tenant.Code, name = tenant.Name, startMonth = await Years.StartMonth(db, null) });
    }
    if (await Auth.Login(db, b.User.Trim(), b.Password, tenant.Code, Caller(http)) is not var (token, who))
    {
        await AccessLog.Failed(db, b.User.Trim(), Caller(http));
        return Results.StatusCode(401);
    }
    await AccessLog.Add(db, who.User, "Signed in", "", "with password", Caller(http), DateTime.UtcNow);
    return Results.Ok(new { token, user = who.User, role = who.Role, code = tenant.Code, name = tenant.Name, startMonth = await Years.StartMonth(db, null) });
});

// ---------- flat owners: anyone registers, an admin approves, an owner reads only their own flats ----------
app.MapPost("/api/register", async (RegisterBody b, HttpContext http) =>
{
    var tenant = await tenants.Find(b.Code ?? "");
    if (tenant == null) return Results.BadRequest(new { error = "Check the association code" });
    await using var db = await tenants.Open(tenant);
    try { await Owners.Register(db, b, Caller(http)); }
    catch (InvalidDataException e) { return Results.BadRequest(new { error = e.Message }); }
    return Results.Ok(new { });
});

async Task<IResult> AsOwner(HttpRequest request, Func<SqlConnection, string[], Task<IResult>> work)
{
    var tenant = await tenants.Find(Prefix(request));
    if (tenant == null) return Results.StatusCode(401);
    await using var db = await tenants.Open(tenant);
    return await Owners.Check(db, request) is var (_, flats) ? await work(db, flats) : Results.StatusCode(401);
}
app.MapGet("/api/owner/statement", (HttpRequest r, string? fy) => AsOwner(r, async (db, flats) =>
{
    var books = await Owners.Statement(db, flats, fy);
    books["matches"] = await BillMatches.Of(db, flats);
    return Results.Ok(books);
}));
app.MapPost("/api/owner/logout", (HttpRequest r) => AsOwner(r, async (db, _) => { await Owners.Logout(db, r); return Results.Ok(new { }); }));

// ---------- access log: everyone adds to it, only admins read it ----------
app.MapPost("/api/access", (HttpContext http, AccessBody b) => As(http.Request, false, async (db, who) =>
{
    await AccessLog.Report(db, who.User, Caller(http), b);
    return Results.Ok(new { });
}));
app.MapGet("/api/access", (HttpRequest r, long? before, int? take, string? user, string? what, string? from, string? to) =>
    As(r, false, async (db, who) => who.Role != "admin" ? Results.StatusCode(403) : Results.Ok(await AccessLog.List(db, before ?? 0, take ?? 10, user, what, from, to))));
app.MapGet("/api/me", (HttpRequest r) => As(r, false, async (db, who) =>
{
    var tenant = (await tenants.Find(Prefix(r)))!;
    return Results.Ok(new { user = who.User, role = who.Role, code = tenant.Code, name = tenant.Name, startMonth = await Years.StartMonth(db, null) });
}));
app.MapPost("/api/logout", (HttpRequest r) => As(r, false, async (db, _) => { await Auth.Logout(db, r); return Results.Ok(); }));

// ---------- financial years: everyone reads them, admins change them ----------
app.MapGet("/api/years", (HttpRequest r) => As(r, false, async (db, _) => Results.Ok(await Years.List(db))));
app.MapPost("/api/years", (HttpRequest r, YearBody b) => As(r, false, async (db, who) =>
{
    if (who.Role != "admin") return Results.StatusCode(403);
    await Years.Add(db, b.Fy ?? "");
    await History.Event(db, who.User, "Financial year", "Added", b.Fy!);
    return Results.Ok(new { });
}));
app.MapPut("/api/years/{fy}", (HttpRequest r, string fy, YearBody b) => As(r, false, async (db, who) =>
{
    if (who.Role != "admin") return Results.StatusCode(403);
    await Years.SetStatus(db, fy, b.Status ?? "", who.User);
    await History.Event(db, who.User, "Financial year", "Changed", fy, "status", now: b.Status);
    return Results.Ok(new { });
}));

// ---------- saved flat dues reports: anyone reads, writers save, admins delete ----------
app.MapGet("/api/dues-reports", (HttpRequest r) => As(r, false, async (db, _) => Results.Ok(await DuesReports.List(db))));
app.MapGet("/api/dues-reports/{id:int}", (HttpRequest r, int id) => As(r, false, async (db, _) =>
    await DuesReports.Get(db, id) is { } report ? Results.Ok(report) : Results.NotFound(new { error = "This report is no longer there" })));
app.MapPost("/api/dues-reports", (HttpRequest r, DuesBody b) => As(r, true, async (db, who) => Results.Ok(new { id = await DuesReports.Save(db, who.User, b) })));
app.MapDelete("/api/dues-reports/{id:int}", (HttpRequest r, int id) => As(r, false, async (db, who) =>
    who.Role != "admin" ? Results.StatusCode(403)
    : await DuesReports.Delete(db, who.User, id) ? Results.Ok(new { }) : Results.NotFound(new { error = "This report is no longer there" })));

// ---------- the other saved reports, with the same rights ----------
// ---------- reconciliation: which payment paid which bill of a flat ----------
app.MapGet("/api/bill-matches", (HttpRequest r) => As(r, false, async (db, _) => Results.Ok(await BillMatches.List(db))));
app.MapPut("/api/bill-matches", (HttpRequest r, MatchesBody b) => As(r, true, async (db, who) =>
{
    await BillMatches.Save(db, who.User, b.Flat, b.Matches ?? []);
    await History.Event(db, who.User, "Reconciliation", "Changed", "Flat " + b.Flat, "matches", now: (b.Matches?.Length ?? 0).ToString());
    return Results.Ok(new { });
}));

app.MapGet("/api/reports", (HttpRequest r) => As(r, false, async (db, _) => Results.Ok(await SavedReports.List(db))));
app.MapGet("/api/reports/{id:int}", (HttpRequest r, int id) => As(r, false, async (db, _) =>
    await SavedReports.Get(db, id) is { } report ? Results.Ok(report) : Results.NotFound(new { error = "This report is no longer there" })));
app.MapPost("/api/reports", (HttpRequest r, ReportBody b) => As(r, true, async (db, who) => Results.Ok(new { id = await SavedReports.Save(db, who.User, b) })));
app.MapDelete("/api/reports/{id:int}", (HttpRequest r, int id) => As(r, false, async (db, who) =>
    who.Role != "admin" ? Results.StatusCode(403)
    : await SavedReports.Delete(db, who.User, id) ? Results.Ok(new { }) : Results.NotFound(new { error = "This report is no longer there" })));

// ---------- users of the signed-in association: admins only ----------
Task<IResult> AsAdmin(HttpRequest request, Func<SqlConnection, SignedIn, Task<IResult>> work) =>
    As(request, false, async (db, who) => who.Role == "admin" ? await work(db, who) : Results.StatusCode(403));

app.MapGet("/api/users", (HttpRequest r) => AsAdmin(r, async (db, _) => Results.Ok(await Users.List(db))));
app.MapPost("/api/users", (HttpRequest r, UserBody b) => AsAdmin(r, async (db, who) =>
{
    await Users.Add(db, b.User, b.Password, b.Role);
    await History.Event(db, who.User, "User", "Added", b.User.Trim(), "role", now: b.Role);
    return Results.Ok(new { });
}));
app.MapPut("/api/users/{name}", (HttpRequest r, string name, UserBody b) => AsAdmin(r, async (db, who) =>
{
    var was = (string?)await Sql.Scalar(db, null, "SELECT Role FROM [AppUser] WHERE UserName=@u", ("@u", name));
    await Users.Change(db, who, name, b.Password, b.Role);
    if (was != b.Role) await History.Event(db, who.User, "User", "Changed", name, "role", was, b.Role);
    if (b.Password.Length > 0) await History.Event(db, who.User, "User", "Changed", name, "password", now: "reset");
    return Results.Ok(new { });
}));
app.MapDelete("/api/users/{name}", (HttpRequest r, string name) => AsAdmin(r, async (db, who) =>
{
    await Users.Remove(db, who, name);
    await History.Event(db, who.User, "User", "Deleted", name);
    return Results.Ok(new { });
}));

app.MapGet("/api/owners", (HttpRequest r) => AsAdmin(r, async (db, _) => Results.Ok(await Owners.List(db))));
app.MapPost("/api/owners", (HttpRequest r, OwnerBody b) => AsAdmin(r, async (db, who) =>
{
    await Owners.Add(db, new RegisterBody(null, string.IsNullOrWhiteSpace(b.Name) ? b.User : b.Name, null, b.Mobile, b.User, b.Password), b.Flats);
    await History.Event(db, who.User, "User", "Added", b.User!.Trim(), "role", now: "flat owner");
    return Results.Ok(new { });
}));
app.MapPut("/api/owners/{name}", (HttpRequest r, string name, OwnerBody b) => AsAdmin(r, async (db, who) =>
{
    if (b.Role is "admin" or "write" or "read")
    {
        await Owners.Grant(db, name, b.Role, b.Password);
        await History.Event(db, who.User, "User", "Added", name, "role", now: b.Role);
        return Results.Ok(new { });
    }
    await Owners.Save(db, name, b.Flats, b.Password);
    await History.Event(db, who.User, "User", "Changed", name, "flats", now: string.Join(", ", b.Flats ?? []));
    if (!string.IsNullOrEmpty(b.Password)) await History.Event(db, who.User, "User", "Changed", name, "password", now: "reset");
    return Results.Ok(new { });
}));
app.MapDelete("/api/owners/{name}", (HttpRequest r, string name) => AsAdmin(r, async (db, who) =>
{
    await Owners.Remove(db, name);
    await History.Event(db, who.User, "User", "Deleted", name);
    return Results.Ok(new { });
}));

// ---------- backup and restore of the signed-in association: admins only ----------
app.MapGet("/api/backup", (HttpRequest r) => AsAdmin(r, async (db, _) =>
    Results.Text((await Backup.Take(db, Prefix(r).ToUpperInvariant())).ToJsonString(), "application/json")));
// the file is read only after the sender is known to be an admin: nobody else can make the server hold it
app.MapPost("/api/backup", (HttpRequest r) => AsAdmin(r, async (db, who) =>
{
    JsonObject backup;
    try { backup = await r.ReadFromJsonAsync<JsonObject>() ?? throw new InvalidDataException("This is not a backup file of this app"); }
    catch (System.Text.Json.JsonException) { throw new InvalidDataException("This is not a backup file of this app"); }
    await Backup.Restore(db, Prefix(r).ToUpperInvariant(), who.User, backup);
    return Results.Ok(new { });
})).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(500_000_000));

app.MapGet("/api/backup/sql", (HttpRequest r) => AsAdmin(r, async (db, _) =>
{
    var file = await SqlBackup.Take(db, builder.Configuration["BackupFolder"]);
    return Results.File(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, FileOptions.DeleteOnClose), "application/octet-stream");
}));

// ---------- platform administrators: the list of associations, never their books ----------
async Task<IResult> AsPlatform(HttpRequest request, Func<Task<IResult>> work)
{
    await using (var db = await tenants.OpenPlatform())
        if (Prefix(request) != Tenants.Platform || await Auth.Check(db, request) == null) return Results.StatusCode(401);
    try { return await work(); }
    catch (InvalidDataException e) { return Results.BadRequest(new { error = e.Message }); }
    catch (SqlException e) { app.Logger.LogError(e, "Platform action failed"); return Results.BadRequest(new { error = "SQL Server refused: " + e.Message }); }
}

app.MapPost("/api/admin/login", async (LoginBody b, HttpContext http) =>
{
    await using var db = await tenants.OpenPlatform();
    return await Auth.Login(db, b.User.Trim(), b.Password, Tenants.Platform, Caller(http)) is var (token, _)
        ? Results.Ok(new { token }) : Results.StatusCode(401);
});
app.MapGet("/api/admin/tenants", (HttpRequest r) => AsPlatform(r, async () => Results.Ok(await tenants.List())));
app.MapPost("/api/admin/tenants", (HttpRequest r, NewTenant b) => AsPlatform(r, async () =>
{
    await tenants.Create(b.Code, b.Name, b.Admin, b.Password, b.StartMonth ?? 4);
    return Results.Ok(new { });
}));
app.MapPut("/api/admin/tenants/{code}", (HttpRequest r, string code, ActiveBody b) => AsPlatform(r, async () =>
{
    await tenants.SetActive(code, b.Active);
    return Results.Ok(new { });
}));

app.MapGet("/api/docs", (HttpRequest r) => As(r, false, async (db, _) =>
{
    var names = new List<string>();
    await using var cmd = Sql.Command(db, null, "SELECT Name FROM [Document]");
    await using var reader = await cmd.ExecuteReaderAsync();
    while (await reader.ReadAsync()) names.Add(reader.GetString(0));
    return Results.Ok(names);
}));

app.MapGet("/api/versions", (HttpRequest r) => As(r, false, async (db, _) =>
{
    var versions = new Dictionary<string, int>();
    await using var cmd = Sql.Command(db, null, "SELECT Name,Version FROM [Document]");
    await using var reader = await cmd.ExecuteReaderAsync();
    while (await reader.ReadAsync()) versions[reader.GetString(0)] = reader.GetInt32(1);
    return Results.Ok(versions);
}));

app.MapGet("/api/docs/{name}", (HttpRequest r, string name) => As(r, false, async (db, _) =>
{
    if (!Documents.IsName(name)) return Results.NotFound();
    await using var tx = (SqlTransaction)await db.BeginTransactionAsync(IsolationLevel.RepeatableRead);
    return await Documents.Read(db, tx, name) is var (doc, version)
        ? Results.Ok(new { text = doc.ToJsonString(), version = version.ToString() }) : Results.NotFound();
}));

// version = the one the caller started from; 409 means someone else saved in between
app.MapPut("/api/docs/{name}", (HttpRequest r, string name, SaveBody b) => As(r, true, async (db, who) =>
{
    if (!Documents.IsName(name)) return Results.NotFound();
    if (JsonNode.Parse(b.Text) is not JsonObject doc) return Results.BadRequest();
    Documents.RequireComplete(name, doc);
    await using var tx = (SqlTransaction)await db.BeginTransactionAsync();
    if (name != "master.json") await Years.RequireOpen(db, tx, name[3..^5]);
    int version;
    try
    {
        if (b.Version == null) { await Sql.Run(db, tx, "INSERT INTO [Document] (Name,Version) VALUES (@n,1)", ("@n", name)); version = 1; }
        else
        {
            if (!int.TryParse(b.Version, out var from) ||
                await Sql.Run(db, tx, "UPDATE [Document] SET Version=Version+1 WHERE Name=@n AND Version=@v", ("@n", name), ("@v", from)) == 0)
                return Results.Conflict();
            version = from + 1;
        }
    }
    catch (SqlException e) when (e.Number is 2627 or 2601) { return Results.Conflict(); }
    var before = (await Documents.Read(db, tx, name))?.Doc;
    if (name == "master.json") await Years.RequireClosedBills(db, tx, before, doc);
    await Documents.Write(db, tx, name, doc);
    var at = DateTime.UtcNow;
    var save = await Documents.Log(db, tx, name, at, who.User, b.Message, b.Text);
    await History.Saved(db, tx, save, name, at, who.User, before, (await Documents.Read(db, tx, name))!.Value.Doc);
    await tx.CommitAsync();
    return Results.Ok(new { version = version.ToString() });
}));

app.MapGet("/api/history", (HttpRequest r, int page, string? area, string? user, string? q) =>
    As(r, false, async (db, who) => Results.Ok(await History.List(db, page, area, user, q, who.Role == "admin"))));
app.MapGet("/api/history/filters", (HttpRequest r) => As(r, false, async (db, who) => Results.Ok(await History.Filters(db, who.Role == "admin"))));

// invoice attachments
static bool IsAttachment(string path) => path.StartsWith("attachments/") && !path.Contains("..") && path.Length <= 400;
app.MapGet("/api/files", (HttpRequest r, string path) => As(r, false, async (db, _) =>
    await Sql.Scalar(db, null, "SELECT Content FROM [StoredFile] WHERE Path=@p", ("@p", path)) is byte[] bytes
        ? Results.Bytes(bytes, "application/octet-stream") : Results.NotFound()));
app.MapPut("/api/files", (HttpRequest r, string path, FileBody b) => As(r, true, async (db, _) =>
{
    if (!IsAttachment(path)) return Results.BadRequest();
    await Sql.Run(db, null, "INSERT INTO [StoredFile] (Path,Content) VALUES (@p,@c)", ("@p", path), ("@c", Convert.FromBase64String(b.Content)));
    return Results.Ok();
}));

app.Run();

record LoginBody(string User, string Password, string? Code);
record YearBody(string? Fy, string? Status);
record UserBody(string User, string Password, string Role);
record NewTenant(string Code, string Name, string Admin, string Password, int? StartMonth);
record ActiveBody(bool Active);
record SaveBody(string Text, string? Version, string Message);
record FileBody(string Content);
