CREATE TABLE IF NOT EXISTS userscript_error_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint TEXT NOT NULL,
  repository TEXT NOT NULL,
  script TEXT NOT NULL,
  source TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  stack TEXT NOT NULL DEFAULT '',
  page_url TEXT NOT NULL DEFAULT '',
  request_json TEXT,
  response_json TEXT,
  scripts_json TEXT,
  reported_count INTEGER NOT NULL DEFAULT 1,
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_userscript_error_occurrences_repository_time
  ON userscript_error_occurrences(repository, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_userscript_error_occurrences_fingerprint_time
  ON userscript_error_occurrences(fingerprint, occurred_at DESC);
