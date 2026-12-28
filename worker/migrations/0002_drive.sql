CREATE TABLE drive_accounts (
  owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  credentials TEXT NOT NULL
);
CREATE TABLE drive_pins (
  owner TEXT NOT NULL REFERENCES drive_accounts(owner) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  resourceKey TEXT,
  PRIMARY KEY(owner, id)
);
