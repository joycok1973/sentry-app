# Sentry App (PWA)

Mobile-first accounting app for apartment associations. An Angular PWA (`app/`) talks to a small .NET 8 API
(`server/`) that keeps the books in SQL Server (2008 or later). People sign in with a username and password.
See [PRD.md](PRD.md) for the product requirements (its storage and sign-in sections are out of date: the books are now in SQL Server).

## Set up the database
```powershell
dotnet run --project server -- setup --server <sql server> --admin <sql login>
```
It asks for that login's password (not saved), creates the `AKAOA` database, creates the limited login `akao_app`
for the API (saved in `server/appsettings.Local.json`, not committed) and asks for the first app user.

Or put the connection string in `server/appsettings.Local.json` yourself and run
`dotnet run --project server -- setup --from-settings`. The file is left as it is.

## Several associations (multi-tenant)
Each association has its own database. The list of them, and the platform administrators, are in the
`AccountsPlatform` database. People sign in with the association code, their username and password.
The SQL login in `appsettings.Local.json` needs permission to create databases.

```powershell
# once: create the platform database and list the existing books as the first association
dotnet run --project server -- platform-init AKAOA "Association name" AKAOA
# a platform administrator, who then adds associations in the app (link on the sign-in screen)
dotnet run --project server -- add-superadmin <name>
# add a user of one association or reset a password (roles: admin, write, read)
dotnet run --project server -- add-user <CODE> <name> write
```

A new association gets a database named `Acc_<CODE>`. Switching one off stops its users signing in; nothing is deleted.

The books are never stored in the browser: every screen reads from the server and every change is saved there,
so the app works only while connected. Other people's changes appear within 30 seconds.

## Run it
```powershell
cd app; npm install; npm run release; cd ..
dotnet run --project server --urls http://0.0.0.0:5095
```
`npm run release` stamps a new version number and puts the app in `server/wwwroot`. From then on the server refuses
older copies: they show **Update required** until the user presses **Update**. No server restart is needed for this.
When developing with `npm start` against a server that has a release, run the server with
`ASPNETCORE_ENVIRONMENT=Development`.

Phones need HTTPS to install the app and use it offline, so put it
behind IIS or another HTTPS front end for real use.

## Publish to IIS from GitHub
Every push to `main` (except changes to notes only) builds the app and server on GitHub, then a runner on the hosting
server copies them into the site folder. **Actions → Publish to IIS → Run workflow** does the same by hand. Every publish makes users press **Update**. No ports need opening for this.

On the server, once:
1. Install IIS and the .NET 8 **Hosting Bundle**.
2. Create a site in `C:\sentry` with its own app pool (.NET CLR version: **No Managed Code**) and an HTTPS binding.
3. Put `appsettings.Local.json` in the site folder. Publishing never replaces or removes it.
4. Add the runner: **Settings → Actions → Runners → New self-hosted runner → Windows**, run the commands shown,
   and answer **Y** to run it as a service (the default account, `NETWORK SERVICE`, is enough).
5. Let the runner write to the site: `icacls C:\sentry /grant "NETWORK SERVICE:(OI)(CI)M"`

For another folder, set the variable `DEPLOY_PATH` under **Settings → Environments → production**.
If a publish fails while copying, the site stays offline; run the workflow again.
Keep the repository private: a runner executes whatever its workflows say.

The IIS server must be able to reach the SQL Server.

## Develop
Run the API on port 5095 (`dotnet run --project server --urls http://localhost:5095`), then `npm start` in `app/`
(http://localhost:4200, `/api` is forwarded to the API). Needs Node 20.19 or later.

## History
Each association's database records one row per added or deleted record and per changed field in `ChangeLog`
(`SaveLog` keeps the full data after every save). In SQL, use the `vHistory` view:

```sql
SELECT ChangedAt, UserName, Area, [Action], Item, Field, OldValue, NewValue
FROM vHistory WHERE Item LIKE '%Flat A-101%' ORDER BY ChangedAt DESC;
```
