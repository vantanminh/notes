CREATE TABLE note_edit_leases (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL,
  holder TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  release_requested INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, note_id)
) WITHOUT ROWID;
CREATE INDEX note_edit_leases_expiry ON note_edit_leases (user_id, expires_at);
