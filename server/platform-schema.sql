-- The platform database: the list of associations and the administrators who manage that list.
-- Each association's books are in its own database (schema.sql).
CREATE TABLE [Tenant] (Code NVARCHAR(20) NOT NULL PRIMARY KEY, Name NVARCHAR(200) NOT NULL, DbName NVARCHAR(128) NOT NULL UNIQUE,
  Active BIT NOT NULL, CreatedAt DATETIME2 NOT NULL);
CREATE TABLE [AppUser] (UserName NVARCHAR(100) NOT NULL PRIMARY KEY, [Password] NVARCHAR(100) NULL,
  Role NVARCHAR(10) NOT NULL CHECK (Role = 'admin'));
CREATE TABLE [Session] (TokenHash VARBINARY(32) NOT NULL PRIMARY KEY, UserName NVARCHAR(100) NOT NULL REFERENCES [AppUser](UserName) ON DELETE CASCADE,
  ExpiresAt DATETIME2 NOT NULL);
