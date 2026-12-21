CREATE TABLE IF NOT EXISTS saved_reports(
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 title TEXT NOT NULL,
 ticker TEXT NOT NULL,
 company_name TEXT NOT NULL,
 audience TEXT NOT NULL CHECK(audience IN ('sell','buy')),
 horizon INTEGER NOT NULL CHECK(horizon BETWEEN 1 AND 10),
 rating TEXT,
 price REAL,
 target REAL,
 report_html TEXT NOT NULL,
 state_json TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_saved_reports_user_updated
 ON saved_reports(user_id, updated_at DESC);
