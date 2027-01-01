-- Sentry App, SQL Server 2008 or later. Money columns are whole paise (rupees x 100).
-- Run once on an empty database (the "setup" command does this).

-- one row per data set ('master.json', 'fy-2026-27.json'); Version detects two people saving at once
CREATE TABLE [Document] (Name NVARCHAR(30) NOT NULL PRIMARY KEY, Version INT NOT NULL);

CREATE TABLE [Ledger] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL,
  Code NVARCHAR(100), Name NVARCHAR(400), [Type] NVARCHAR(20), [Group] NVARCHAR(200), IsBank BIT, IsCash BIT, IsFlatLedger BIT, [System] BIT, Active BIT,
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [PayerMap] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL,
  PayerKey NVARCHAR(400), LedgerId NVARCHAR(100), FlatNo NVARCHAR(20), [Count] INT, LastUsed NVARCHAR(30),
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [TagRule] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL,
  Pattern NVARCHAR(400), Direction NVARCHAR(5), LedgerId NVARCHAR(100), FlatNo NVARCHAR(20), Priority INT,
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [FixedDeposit] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL,
  Bank NVARCHAR(400), FdNo NVARCHAR(100), Principal BIGINT, Rate FLOAT, StartDate NVARCHAR(10), MaturityDate NVARCHAR(10), Status NVARCHAR(10), LedgerId NVARCHAR(100), MaturityAmount BIGINT, Kind NVARCHAR(10), Instalment BIGINT,
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [BankAccount] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL,
  Name NVARCHAR(400), BankName NVARCHAR(400), AccountNo NVARCHAR(50), Ifsc NVARCHAR(20), LedgerId NVARCHAR(100),
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [Setting] ([Key] NVARCHAR(100) NOT NULL PRIMARY KEY, [Value] NVARCHAR(1000) NOT NULL, IsNumber BIT NOT NULL);

-- everyone we receive from or pay, flats included
CREATE TABLE [Party] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL, [Type] NVARCHAR(10) NOT NULL, SubType NVARCHAR(50), Name NVARCHAR(400),
  FlatNo NVARCHAR(20), OwnerName NVARCHAR(400), TenantName NVARCHAR(400), Phone NVARCHAR(100), OwnerMobile NVARCHAR(100), OwnerContact NVARCHAR(400),
  TenantMobile NVARCHAR(100), TenantContact NVARCHAR(400), MonthlyMaintenance BIGINT, Active BIT,
  Address NVARCHAR(1000), Gstin NVARCHAR(20), Notes NVARCHAR(2000),
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [VendorContact] (VendorId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  Name NVARCHAR(200), [Role] NVARCHAR(20), Phone NVARCHAR(100), Phone2 NVARCHAR(100), Email NVARCHAR(200), PRIMARY KEY (VendorId, Seq));

CREATE TABLE [Invoice] (Id NVARCHAR(100) NOT NULL PRIMARY KEY, Seq INT NOT NULL, VendorId NVARCHAR(100),
  Vendor NVARCHAR(400), [Date] DATE, Reference NVARCHAR(400), Narration NVARCHAR(2000), Amount BIGINT, Status NVARCHAR(10),
  PaidDate NVARCHAR(10), PaidNote NVARCHAR(1000), PaidTxnId NVARCHAR(100),
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT);

CREATE TABLE [InvoiceAttachment] (InvoiceId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  Name NVARCHAR(400), Path NVARCHAR(400), [Type] NVARCHAR(100), Size BIGINT, PRIMARY KEY (InvoiceId, Seq));

-- ---------- one set per financial year ----------
CREATE TABLE [OpeningBalance] (Fy NVARCHAR(7) NOT NULL, Id NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  LedgerId NVARCHAR(100), FlatNo NVARCHAR(20), VendorId NVARCHAR(100), Debit BIGINT, Credit BIGINT,
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT, PRIMARY KEY (Fy, Id));

CREATE TABLE [StatementImport] (Fy NVARCHAR(7) NOT NULL, Id NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  FileName NVARCHAR(400), FileHash NVARCHAR(200), PeriodFrom NVARCHAR(10), PeriodTo NVARCHAR(10), OpeningBal BIGINT, ClosingBal BIGINT,
  TotalDr BIGINT, TotalCr BIGINT, NewCount INT, DupCount INT, SkippedCount INT, [By] NVARCHAR(100), [At] NVARCHAR(30),
  BankLedgerId NVARCHAR(100), Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT, PRIMARY KEY (Fy, Id));

CREATE TABLE [BankTxn] (Fy NVARCHAR(7) NOT NULL, Id NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  Fp NVARCHAR(200), ImportId NVARCHAR(100), [Date] DATE, ChqNo NVARCHAR(50), Cod NVARCHAR(20), Reference NVARCHAR(2000), Narration NVARCHAR(2000),
  Debit BIGINT, Credit BIGINT, Balance BIGINT, LedgerId NVARCHAR(100), FlatNo NVARCHAR(20), TagSource NVARCHAR(10),
  SuggestedLedgerId NVARCHAR(100), SuggestedFlatNo NVARCHAR(20), Confidence FLOAT, Reason NVARCHAR(1000), Status NVARCHAR(10),
  LinkedTxnId NVARCHAR(100), PayerKey NVARCHAR(400), VendorId NVARCHAR(100),
  BankLedgerId NVARCHAR(100), Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT, PRIMARY KEY (Fy, Id));

CREATE TABLE [BankTxnSplit] (Fy NVARCHAR(7) NOT NULL, TxnId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  FlatNo NVARCHAR(20), VendorId NVARCHAR(100), Amount BIGINT, PRIMARY KEY (Fy, TxnId, Seq));

CREATE TABLE [ManualTxnSplit] (Fy NVARCHAR(7) NOT NULL, TxnId NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  FlatNo NVARCHAR(20), VendorId NVARCHAR(100), Amount BIGINT, PRIMARY KEY (Fy, TxnId, Seq));

CREATE TABLE [ManualTxn] (Fy NVARCHAR(7) NOT NULL, Id NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  [Date] DATE, Narration NVARCHAR(2000), Amount BIGINT, [Type] NVARCHAR(10), [Mode] NVARCHAR(10), LedgerId NVARCHAR(100), FlatNo NVARCHAR(20), VendorId NVARCHAR(100),
  BankLedgerId NVARCHAR(100), Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT, PRIMARY KEY (Fy, Id));

CREATE TABLE [Demand] (Fy NVARCHAR(7) NOT NULL, Id NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  FlatNo NVARCHAR(20), [Month] NVARCHAR(7), Amount BIGINT,
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT, PRIMARY KEY (Fy, Id));

CREATE TABLE [FlatDue] (Fy NVARCHAR(7) NOT NULL, Id NVARCHAR(100) NOT NULL, Seq INT NOT NULL,
  FlatNo NVARCHAR(20), [Date] DATE, Reference NVARCHAR(400), Narration NVARCHAR(2000), Amount BIGINT,
  Rev INT, UpdatedAt NVARCHAR(30), UpdatedBy NVARCHAR(100), Deleted BIT, PRIMARY KEY (Fy, Id));

-- the financial years; a closed one cannot be changed
CREATE TABLE [FinYear] (Fy NVARCHAR(7) NOT NULL PRIMARY KEY, StartDate DATE NOT NULL, EndDate DATE NOT NULL,
  Status NVARCHAR(10) NOT NULL DEFAULT 'open' CHECK (Status IN ('open','closed')), ClosedBy NVARCHAR(100) NULL, ClosedAt DATETIME2 NULL);

-- ---------- history, attachments, sign-in ----------
CREATE TABLE [SaveLog] (Id INT IDENTITY(1,1) PRIMARY KEY, DocName NVARCHAR(30) NOT NULL, SavedAt DATETIME2 NOT NULL,
  UserName NVARCHAR(100) NOT NULL, Message NVARCHAR(1000) NOT NULL, Snapshot VARBINARY(MAX) NOT NULL);   -- gzip of the data set after the save

CREATE TABLE [StoredFile] (Path NVARCHAR(400) NOT NULL PRIMARY KEY, Content VARBINARY(MAX) NOT NULL);

CREATE TABLE [AppUser] (UserName NVARCHAR(100) NOT NULL PRIMARY KEY, [Password] NVARCHAR(100) NULL,   -- kept as typed; NULL or empty cannot sign in
  Role NVARCHAR(10) NOT NULL CHECK (Role IN ('admin','write','read')));

CREATE TABLE [Session] (TokenHash VARBINARY(32) NOT NULL PRIMARY KEY, UserName NVARCHAR(100) NOT NULL REFERENCES [AppUser](UserName) ON DELETE CASCADE,
  ExpiresAt DATETIME2 NOT NULL);
