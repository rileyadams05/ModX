PRAGMA foreign_keys = ON;

CREATE TABLE emulator_cheat_releases (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  title TEXT NOT NULL,
  platform TEXT NOT NULL,
  emulator TEXT NOT NULL,
  version TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  github_path TEXT NOT NULL UNIQUE,
  github_sha TEXT NOT NULL,
  github_download_url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK(file_size > 0 AND file_size <= 2097152),
  cheat_count INTEGER NOT NULL CHECK(cheat_count > 0 AND cheat_count <= 500),
  contributor_name TEXT,
  uploader_abuse_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published', 'taken_down')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_emulator_cheats_game_status
  ON emulator_cheat_releases(game_id, status, created_at DESC);
