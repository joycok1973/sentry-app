using System.Collections.Concurrent;
using Microsoft.Data.SqlClient;

/// <summary>The vendor list with its contacts, and the vendor link on invoices and payments.</summary>
public static class Vendors
{
    private const string Upgrade = @"SET XACT_ABORT ON;
IF OBJECT_ID('[Vendor]') IS NULL CREATE TABLE [Vendor] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL,
  Name NVARCHAR(400), Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);
IF COL_LENGTH('Vendor','Address') IS NULL ALTER TABLE [Vendor] ADD Address NVARCHAR(1000) NULL;
IF COL_LENGTH('Vendor','Gstin') IS NULL ALTER TABLE [Vendor] ADD Gstin NVARCHAR(20) NULL;
IF COL_LENGTH('Vendor','Notes') IS NULL ALTER TABLE [Vendor] ADD Notes NVARCHAR(2000) NULL;
IF OBJECT_ID('[VendorContact]') IS NULL CREATE TABLE [VendorContact] (VendorId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  Name NVARCHAR(200), Phone NVARCHAR(100), Email NVARCHAR(200), PRIMARY KEY (VendorId, Seq));
IF COL_LENGTH('Invoice','VendorId') IS NULL ALTER TABLE [Invoice] ADD VendorId NVARCHAR(100) NULL;
IF COL_LENGTH('BankTxn','VendorId') IS NULL ALTER TABLE [BankTxn] ADD VendorId NVARCHAR(100) NULL;
IF COL_LENGTH('ManualTxn','VendorId') IS NULL ALTER TABLE [ManualTxn] ADD VendorId NVARCHAR(100) NULL;
-- a vendor first held one contact in its own columns: move it to the contact list
IF COL_LENGTH('Vendor','ContactPerson') IS NOT NULL
BEGIN
  BEGIN TRANSACTION;
  EXEC('INSERT INTO [VendorContact] (VendorId,Seq,Name,Phone,Email) SELECT Id,0,ContactPerson,Phone,Email FROM [Vendor]
        WHERE COALESCE(ContactPerson,Phone,Email) IS NOT NULL');
  EXEC('ALTER TABLE [Vendor] DROP COLUMN ContactPerson, Phone, Email');
  COMMIT;
END";

    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Databases made before vendors, or their contact list, get what is missing.</summary>
    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await Sql.Run(db, null, Upgrade);
        Ready[db.Database] = true;
    }
}
