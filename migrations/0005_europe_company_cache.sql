CREATE TABLE IF NOT EXISTS europe_company_cache(
 symbol TEXT PRIMARY KEY,
 payload_json TEXT NOT NULL,
 updated_at INTEGER NOT NULL
);
