CREATE TABLE official_catalogue_meta (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  schema_version INTEGER NOT NULL,
  revision TEXT NOT NULL,
  generated_at TEXT NOT NULL
);

CREATE TABLE official_catalogue_games (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  support_state TEXT NOT NULL
    CHECK(support_state IN ('supported', 'unsupported', 'no_trainer', 'unknown', 'incompatible_build', 'incompatible_store', 'update_required')),
  support_reason TEXT,
  engine TEXT
);

CREATE TABLE official_catalogue_identifiers (
  game_id TEXT NOT NULL REFERENCES official_catalogue_games(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  source_game_id TEXT NOT NULL,
  PRIMARY KEY(game_id, source),
  UNIQUE(source, source_game_id)
);

CREATE TABLE official_catalogue_executables (
  game_id TEXT NOT NULL REFERENCES official_catalogue_games(id) ON DELETE CASCADE,
  executable_name TEXT NOT NULL,
  PRIMARY KEY(game_id, executable_name)
);

CREATE TABLE official_catalogue_distributions (
  game_id TEXT NOT NULL REFERENCES official_catalogue_games(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  supported INTEGER NOT NULL CHECK(supported IN (0, 1)),
  reason TEXT,
  PRIMARY KEY(game_id, source)
);

CREATE TABLE official_catalogue_trainers (
  game_id TEXT NOT NULL REFERENCES official_catalogue_games(id) ON DELETE CASCADE,
  trainer_version TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  PRIMARY KEY(game_id, trainer_version)
);

INSERT INTO official_catalogue_meta(singleton, schema_version, revision, generated_at)
VALUES(1, 1, '2026-09-16.1', '2026-09-16T00:00:00Z');

INSERT INTO official_catalogue_games(id, name, support_state, support_reason, engine) VALUES
  ('call-of-duty', 'Call of Duty', 'no_trainer', 'trainer_not_available', NULL),
  ('fortnite', 'Fortnite', 'unsupported', 'online_only', NULL),
  ('ghost-recon-breakpoint', 'Ghost Recon Breakpoint', 'no_trainer', 'trainer_not_available', NULL),
  ('grand-theft-auto-v', 'Grand Theft Auto V', 'no_trainer', 'trainer_not_available', NULL),
  ('marvels-spider-man-2', 'Marvel''s Spider-Man 2', 'no_trainer', 'trainer_not_available', NULL),
  ('payday-3', 'PAYDAY 3', 'no_trainer', 'trainer_not_available', NULL),
  ('ready-or-not', 'Ready or Not', 'no_trainer', 'trainer_not_available', NULL),
  ('schedule-i', 'Schedule I', 'no_trainer', 'trainer_not_available', NULL),
  ('tom-clancy-s-ghost-recon-wildlands', 'Tom Clancy''s Ghost Recon Wildlands', 'no_trainer', 'trainer_not_available', NULL),
  ('tom-clancy-s-rainbow-six-siege', 'Tom Clancy''s Rainbow Six Siege', 'unsupported', 'online_only', NULL);

INSERT INTO official_catalogue_identifiers(game_id, source, source_game_id) VALUES
  ('grand-theft-auto-v', 'steam', '271590'),
  ('marvels-spider-man-2', 'steam', '2651280'),
  ('payday-3', 'steam', '1272080'),
  ('ready-or-not', 'steam', '1144200'),
  ('schedule-i', 'steam', '3164500'),
  ('tom-clancy-s-ghost-recon-wildlands', 'steam', '460930'),
  ('tom-clancy-s-rainbow-six-siege', 'steam', '359550');

INSERT INTO official_catalogue_executables(game_id, executable_name) VALUES
  ('call-of-duty', 'cod.exe'),
  ('fortnite', 'FortniteClient-Win64-Shipping.exe'),
  ('ghost-recon-breakpoint', 'GRB.exe'),
  ('grand-theft-auto-v', 'GTA5.exe'),
  ('grand-theft-auto-v', 'GTA5_Enhanced.exe'),
  ('marvels-spider-man-2', 'Spider-Man2.exe'),
  ('payday-3', 'PAYDAY3Client-Win64-Shipping.exe'),
  ('ready-or-not', 'ReadyOrNot-Win64-Shipping.exe'),
  ('schedule-i', 'Schedule I.exe'),
  ('tom-clancy-s-ghost-recon-wildlands', 'GRW.exe'),
  ('tom-clancy-s-rainbow-six-siege', 'RainbowSix.exe');

INSERT INTO official_catalogue_distributions(game_id, source, supported, reason) VALUES
  ('marvels-spider-man-2', 'steam', 1, NULL),
  ('payday-3', 'steam', 1, NULL),
  ('ready-or-not', 'steam', 1, NULL),
  ('schedule-i', 'steam', 1, NULL);
