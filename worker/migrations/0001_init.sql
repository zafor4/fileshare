CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL,
  name TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PRIVATE', 'PUBLIC')),
  shareToken TEXT UNIQUE,
  parentId TEXT REFERENCES folders(id) ON DELETE CASCADE,
  ownerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX folders_owner_parent ON folders(ownerId, parentId);
CREATE INDEX folders_parent ON folders(parentId);
CREATE INDEX folders_visibility ON folders(visibility);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('FILE', 'LINK', 'CREDENTIAL')),
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PRIVATE', 'PUBLIC')),
  shareToken TEXT UNIQUE,
  folderId TEXT REFERENCES folders(id) ON DELETE SET NULL,
  ownerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT,
  fileName TEXT,
  filePath TEXT,
  mimeType TEXT,
  fileSize INTEGER,
  username TEXT,
  secretEnc TEXT,
  notes TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX items_owner_folder ON items(ownerId, folderId);
CREATE INDEX items_folder ON items(folderId);
CREATE INDEX items_visibility ON items(visibility);

CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  resetAt INTEGER NOT NULL
);
