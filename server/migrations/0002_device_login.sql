-- TV-style login: a browser shows user_code, a signed-in phone approves it.
CREATE TABLE device_logins (
  user_code TEXT PRIMARY KEY,
  device_hash TEXT NOT NULL UNIQUE,
  user_id TEXT,
  client TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
