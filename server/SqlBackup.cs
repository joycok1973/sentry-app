using Microsoft.Data.SqlClient;

/// <summary>A native SQL Server backup (.bak) of one association's database, fetched back through the connection.</summary>
public static class SqlBackup
{
    private static readonly SemaphoreSlim One = new(1);

    /// <summary>
    /// Returns a temporary local file holding the backup; the caller deletes it. SQL Server writes the .bak on its own
    /// disk (its backup folder unless <paramref name="folder"/> is given), so the login needs backup and bulk-read rights.
    /// </summary>
    public static async Task<string> Take(SqlConnection db, string? folder = null)
    {
        await One.WaitAsync();
        var local = Path.Combine(Path.GetTempPath(), $"acc-{Guid.NewGuid():N}.bak");
        try
        {
            folder ??= await DefaultFolder(db);
            var onServer = folder.TrimEnd('\\', '/') + (folder.Contains('/') ? "/" : "\\") + db.Database + "_app_download.bak";
            var disk = "N'" + onServer.Replace("'", "''") + "'";
            // COPY_ONLY leaves any scheduled backup chain alone; INIT overwrites a file left from last time
            await Run(db, $"BACKUP DATABASE [{db.Database.Replace("]", "]]")}] TO DISK={disk} WITH COPY_ONLY, INIT, CHECKSUM");
            try
            {
                await Run(db, $"RESTORE VERIFYONLY FROM DISK={disk} WITH CHECKSUM");
                await using var cmd = Sql.Command(db, null, $"SELECT BulkColumn FROM OPENROWSET(BULK {disk}, SINGLE_BLOB) AS f");
                cmd.CommandTimeout = 1800;
                await using var r = await cmd.ExecuteReaderAsync(System.Data.CommandBehavior.SequentialAccess);
                if (!await r.ReadAsync()) throw new InvalidDataException("SQL Server returned no backup file");
                await using var target = File.Create(local);
                await r.GetStream(0).CopyToAsync(target);
            }
            finally
            {
                // tidy up the server's copy; without the right to do this the next backup overwrites it
                try { await Run(db, $"EXEC master.dbo.xp_delete_file 0, {disk}"); } catch (SqlException) { }
            }
            return local;
        }
        catch (Exception e)
        {
            File.Delete(local);
            if (e is SqlException) throw new InvalidDataException("SQL Server refused: " + e.Message);
            throw;
        }
        finally { One.Release(); }
    }

    private static async Task Run(SqlConnection db, string sql)
    {
        await using var cmd = Sql.Command(db, null, sql);
        cmd.CommandTimeout = 1800;
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<string> DefaultFolder(SqlConnection db)
    {
        await using var cmd = Sql.Command(db, null,
            @"EXEC master.dbo.xp_instance_regread N'HKEY_LOCAL_MACHINE', N'Software\Microsoft\MSSQLServer\MSSQLServer', N'BackupDirectory'");
        await using var r = await cmd.ExecuteReaderAsync();
        return await r.ReadAsync() && !r.IsDBNull(1) ? r.GetString(1)
            : throw new InvalidDataException("Set BackupFolder in appsettings.Local.json to a folder SQL Server can write to");
    }
}
