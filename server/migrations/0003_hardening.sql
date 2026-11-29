-- Per-email daily budgets for login codes (survive code resends) and D1 usage accounting for notes.
ALTER TABLE login_codes ADD COLUMN window_start INTEGER NOT NULL DEFAULT 0;
ALTER TABLE login_codes ADD COLUMN sends INTEGER NOT NULL DEFAULT 0;
ALTER TABLE login_codes ADD COLUMN day_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN notes_bytes INTEGER NOT NULL DEFAULT 0;
