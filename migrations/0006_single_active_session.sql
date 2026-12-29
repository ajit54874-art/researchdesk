-- Single active session per approved account: a new login revokes all
-- previous sessions. Revoked rows stay as tombstones until expiry so
-- the old device can be told it was signed in on another device.
ALTER TABLE sessions ADD COLUMN revoked_reason TEXT;
ALTER TABLE sessions ADD COLUMN created_at INTEGER;
UPDATE sessions SET revoked_reason='signed_in_elsewhere'
 WHERE revoked_reason IS NULL AND rowid NOT IN
 (SELECT MAX(rowid) FROM sessions WHERE revoked_reason IS NULL GROUP BY user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_one_active
 ON sessions(user_id) WHERE revoked_reason IS NULL;
