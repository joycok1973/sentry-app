using System.Collections.Concurrent;
using Microsoft.Data.SqlClient;

/// <summary>
/// Databases made by earlier versions get what is missing, and their separate flat and vendor tables become the one
/// Party table. The old tables are kept, renamed to Flat_old and Vendor_old.
/// </summary>
public static class Vendors
{
    private const string Upgrade = @"SET XACT_ABORT ON;
IF OBJECT_ID('[VendorContact]') IS NULL CREATE TABLE [VendorContact] (VendorId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  Name NVARCHAR(200), Phone NVARCHAR(100), Email NVARCHAR(200), PRIMARY KEY (VendorId, Seq));
IF COL_LENGTH('Invoice','VendorId') IS NULL ALTER TABLE [Invoice] ADD VendorId NVARCHAR(100) NULL;
IF COL_LENGTH('BankTxn','VendorId') IS NULL ALTER TABLE [BankTxn] ADD VendorId NVARCHAR(100) NULL;
IF COL_LENGTH('ManualTxn','VendorId') IS NULL ALTER TABLE [ManualTxn] ADD VendorId NVARCHAR(100) NULL;
-- receivables and payables
IF COL_LENGTH('Ledger','Party') IS NULL ALTER TABLE [Ledger] ADD Party NVARCHAR(10) NULL;
IF COL_LENGTH('Invoice','Kind') IS NULL ALTER TABLE [Invoice] ADD Kind NVARCHAR(10) NULL;
IF COL_LENGTH('Invoice','AccountId') IS NULL ALTER TABLE [Invoice] ADD AccountId NVARCHAR(100) NULL;
IF COL_LENGTH('Invoice','HeadId') IS NULL ALTER TABLE [Invoice] ADD HeadId NVARCHAR(100) NULL;
IF COL_LENGTH('Invoice','FlatNo') IS NULL ALTER TABLE [Invoice] ADD FlatNo NVARCHAR(20) NULL;
-- an older vendor table is brought up to date before it is copied
IF OBJECT_ID('[Vendor]') IS NOT NULL
BEGIN
  IF COL_LENGTH('Vendor','Address') IS NULL ALTER TABLE [Vendor] ADD Address NVARCHAR(1000) NULL;
  IF COL_LENGTH('Vendor','Gstin') IS NULL ALTER TABLE [Vendor] ADD Gstin NVARCHAR(20) NULL;
  IF COL_LENGTH('Vendor','Notes') IS NULL ALTER TABLE [Vendor] ADD Notes NVARCHAR(2000) NULL;
  IF COL_LENGTH('Vendor','Type') IS NULL ALTER TABLE [Vendor] ADD [Type] NVARCHAR(10) NULL;
  -- a vendor first held one contact in its own columns: move it to the contact list
  IF COL_LENGTH('Vendor','ContactPerson') IS NOT NULL
  BEGIN
    BEGIN TRANSACTION;
    EXEC('INSERT INTO [VendorContact] (VendorId,Seq,Name,Phone,Email) SELECT Id,0,ContactPerson,Phone,Email FROM [Vendor]
          WHERE COALESCE(ContactPerson,Phone,Email) IS NOT NULL');
    EXEC('ALTER TABLE [Vendor] DROP COLUMN ContactPerson, Phone, Email');
    COMMIT;
  END
END";

    // One transaction: either the Party table is there with everyone in it, or nothing changed. An old table is only
    // set aside after its rows are counted in the new one.
    private const string Merge = @"SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
EXEC sp_getapplock @Resource = 'party-table', @LockMode = 'Exclusive';
IF OBJECT_ID('[Party]') IS NULL
BEGIN
  CREATE TABLE [Party] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL, [Type] NVARCHAR(10) NOT NULL, Name NVARCHAR(400),
    FlatNo NVARCHAR(20), OwnerName NVARCHAR(400), TenantName NVARCHAR(400), Phone NVARCHAR(100), OwnerMobile NVARCHAR(100), OwnerContact NVARCHAR(400),
    TenantMobile NVARCHAR(100), TenantContact NVARCHAR(400), MonthlyMaintenance BIGINT, Active BIT,
    Address NVARCHAR(1000), Gstin NVARCHAR(20), Notes NVARCHAR(2000),
    Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);
  IF OBJECT_ID('[Flat]') IS NOT NULL
  BEGIN
    INSERT INTO [Party] (Id,Seq,[Type],Name,FlatNo,OwnerName,TenantName,Phone,OwnerMobile,OwnerContact,TenantMobile,TenantContact,MonthlyMaintenance,Active,Rev,UpdatedAt,UpdatedBy,Deleted)
      SELECT Id,Seq,'customer','Flat ' + ISNULL(FlatNo,''),ISNULL(FlatNo,''),OwnerName,TenantName,Phone,OwnerMobile,OwnerContact,TenantMobile,TenantContact,MonthlyMaintenance,Active,Rev,UpdatedAt,UpdatedBy,Deleted FROM [Flat];
    IF (SELECT COUNT(*) FROM [Party] WHERE FlatNo IS NOT NULL) <> (SELECT COUNT(*) FROM [Flat]) RAISERROR('Not every flat was copied', 16, 1);
    IF EXISTS (SELECT 1 FROM [Flat]) EXEC sp_rename 'Flat', 'Flat_old';
    ELSE DROP TABLE [Flat];
  END
  IF OBJECT_ID('[Vendor]') IS NOT NULL
  BEGIN
    INSERT INTO [Party] (Id,Seq,[Type],Name,Address,Gstin,Notes,Rev,UpdatedAt,UpdatedBy,Deleted)
      SELECT Id,Seq,ISNULL([Type],'supplier'),Name,Address,Gstin,Notes,Rev,UpdatedAt,UpdatedBy,Deleted FROM [Vendor];
    IF (SELECT COUNT(*) FROM [Party] WHERE FlatNo IS NULL) <> (SELECT COUNT(*) FROM [Vendor]) RAISERROR('Not every supplier was copied', 16, 1);
    IF EXISTS (SELECT 1 FROM [Vendor]) EXEC sp_rename 'Vendor', 'Vendor_old';
    ELSE DROP TABLE [Vendor];
  END
END
COMMIT;
END TRY
BEGIN CATCH
  DECLARE @why NVARCHAR(2048);
  SET @why = ERROR_MESSAGE();
  IF @@TRANCOUNT > 0 ROLLBACK;
  RAISERROR('%s', 16, 1, @why);   -- not THROW, which SQL Server 2008 does not have
END CATCH";

    // sub types, contacts of flats, and entries shared between any parties
    private const string Later = @"SET XACT_ABORT ON;
IF COL_LENGTH('FixedDeposit','MaturityAmount') IS NULL ALTER TABLE [FixedDeposit] ADD MaturityAmount BIGINT NULL;
IF COL_LENGTH('FixedDeposit','Kind') IS NULL ALTER TABLE [FixedDeposit] ADD Kind NVARCHAR(10) NULL;
IF COL_LENGTH('FixedDeposit','Instalment') IS NULL ALTER TABLE [FixedDeposit] ADD Instalment BIGINT NULL;
IF COL_LENGTH('BankTxn','BankLedgerId') IS NULL ALTER TABLE [BankTxn] ADD BankLedgerId NVARCHAR(100) NULL;
IF COL_LENGTH('ManualTxn','BankLedgerId') IS NULL ALTER TABLE [ManualTxn] ADD BankLedgerId NVARCHAR(100) NULL;
IF COL_LENGTH('StatementImport','BankLedgerId') IS NULL ALTER TABLE [StatementImport] ADD BankLedgerId NVARCHAR(100) NULL;
IF COL_LENGTH('Party','SubType') IS NULL ALTER TABLE [Party] ADD SubType NVARCHAR(50) NULL;
IF COL_LENGTH('VendorContact','Role') IS NULL ALTER TABLE [VendorContact] ADD [Role] NVARCHAR(20) NULL;
IF COL_LENGTH('VendorContact','Phone2') IS NULL ALTER TABLE [VendorContact] ADD Phone2 NVARCHAR(100) NULL;
IF COL_LENGTH('OpeningBalance','VendorId') IS NULL ALTER TABLE [OpeningBalance] ADD VendorId NVARCHAR(100) NULL;
IF COL_LENGTH('Ledger','Shows') IS NULL ALTER TABLE [Ledger] ADD Shows NVARCHAR(60) NULL;
IF COL_LENGTH('BankTxnSplit','VendorId') IS NULL ALTER TABLE [BankTxnSplit] ADD VendorId NVARCHAR(100) NULL;
IF OBJECT_ID('[ManualTxnSplit]') IS NULL CREATE TABLE [ManualTxnSplit] (Fy NVARCHAR(7) NOT NULL, TxnId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  FlatNo NVARCHAR(20), VendorId NVARCHAR(100), Amount BIGINT, PRIMARY KEY (Fy, TxnId, Seq));
-- parties are now receivable or payable, with a sub type
EXEC('UPDATE [Party] SET [Type] = CASE [Type] WHEN ''supplier'' THEN ''payable'' ELSE ''receivable'' END WHERE [Type] IN (''supplier'',''customer'',''both'')');
EXEC('UPDATE [Party] SET SubType = CASE WHEN FlatNo IS NULL THEN ''Other'' ELSE ''Flat'' END, Name = CASE WHEN FlatNo IS NULL THEN Name ELSE FlatNo END WHERE SubType IS NULL');";

    private static readonly ConcurrentDictionary<string, bool> Ready = new(StringComparer.OrdinalIgnoreCase);

    private static readonly SemaphoreSlim One = new(1);

    public static async Task Ensure(SqlConnection db)
    {
        if (Ready.ContainsKey(db.Database)) return;
        await One.WaitAsync();   // the first requests after a release arrive together; only one of them upgrades
        try
        {
            if (Ready.ContainsKey(db.Database)) return;
            await Sql.Run(db, null, Upgrade);
            await Sql.Run(db, null, Merge);
            await Sql.Run(db, null, Later);
            Ready[db.Database] = true;
        }
        finally { One.Release(); }
    }
}
