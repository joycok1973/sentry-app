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
**Actions → Publish to IIS → Run workflow** builds the app and server and copies them to the server with Web Deploy.
Every publish makes users press **Update**.

On the server, once:
1. Install IIS, the .NET 8 **Hosting Bundle** and **Web Deploy 3.6** (including the Web Management Service).
2. Create a site with its own app pool (.NET CLR version: **No Managed Code**) and an HTTPS binding.
3. Put `appsettings.Local.json` in the site folder. Publishing never replaces or removes it.
4. Open port 8172 and give a deploy user rights on the site only (IIS Manager Permissions, plus write access to the folder).
   Port 8172 needs a certificate GitHub trusts; a self-signed one is refused.

On GitHub, once: **Settings → Environments → production**, add the secrets `DEPLOY_SERVER` (host name),
`DEPLOY_SITE` (IIS site name), `DEPLOY_USER` and `DEPLOY_PASSWORD`. Avoid `"` and `%` in the password.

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
