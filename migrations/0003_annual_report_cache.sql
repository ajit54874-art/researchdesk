CREATE TABLE IF NOT EXISTS annual_report_cache(
 cache_key TEXT PRIMARY KEY,
 symbol TEXT,
 scrip TEXT,
 report_year INTEGER,
 file TEXT NOT NULL,
 url TEXT,
 filed TEXT,
 status TEXT NOT NULL,
 parsed_json TEXT,
 retry_after INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
