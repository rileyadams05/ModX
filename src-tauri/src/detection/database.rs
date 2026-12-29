use super::model::{DetectedGame, LogicalGame};
use rusqlite::{Connection, params};
use std::path::Path;

pub fn open(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY,title TEXT NOT NULL,normalized_title TEXT NOT NULL,last_detected INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS game_installations(id TEXT PRIMARY KEY,game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,source TEXT NOT NULL,source_game_id TEXT,source_namespace TEXT,install_directory TEXT NOT NULL,executable_path TEXT,launch_uri TEXT,installed INTEGER NOT NULL,last_detected INTEGER NOT NULL,frameworks TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS game_identifiers(game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,source TEXT NOT NULL,source_game_id TEXT NOT NULL,PRIMARY KEY(game_id,source));
      CREATE TABLE IF NOT EXISTS artwork(game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,kind TEXT NOT NULL,path TEXT NOT NULL,provider TEXT NOT NULL,PRIMARY KEY(game_id,kind));
      CREATE TABLE IF NOT EXISTS trainers(game_id TEXT PRIMARY KEY,trainer_version TEXT NOT NULL,definition_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trainer_features(game_id TEXT NOT NULL,feature_id TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,PRIMARY KEY(game_id,feature_id));
      CREATE TABLE IF NOT EXISTS game_versions(installation_id TEXT PRIMARY KEY,game_version TEXT,executable_version TEXT,last_detected INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS recent_games(game_id TEXT PRIMARY KEY,last_used INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS user_hidden_games(logical_game_id TEXT PRIMARY KEY,hidden_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS manual_installations(id TEXT PRIMARY KEY,title TEXT NOT NULL,executable_path TEXT NOT NULL,created_at INTEGER NOT NULL);"
    ).map_err(|e|e.to_string())?;
    let _ = conn.execute(
        "ALTER TABLE game_installations ADD COLUMN source_namespace TEXT",
        [],
    );
    conn.execute_batch("CREATE TABLE IF NOT EXISTS user_cover_overrides(game_id TEXT PRIMARY KEY,path TEXT NOT NULL);")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn user_cover(conn: &Connection, game_id: &str) -> Option<String> {
    conn.query_row("SELECT path FROM user_cover_overrides WHERE game_id=?1", [game_id], |row| row.get(0)).ok()
}

pub fn set_user_cover(conn: &Connection, game_id: &str, path: &str) -> Result<(), String> {
    conn.execute("INSERT INTO user_cover_overrides(game_id,path) VALUES(?1,?2) ON CONFLICT(game_id) DO UPDATE SET path=excluded.path", params![game_id,path])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn begin_scan(conn: &Connection) -> Result<(), String> {
    conn.execute("UPDATE game_installations SET installed=0", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn persist(conn: &mut Connection, games: &[LogicalGame]) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for game in games {
        let now = game
            .installations
            .iter()
            .map(|x| x.last_detected)
            .max()
            .unwrap_or_default();
        tx.execute("INSERT INTO games(id,title,normalized_title,last_detected) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET title=excluded.title,normalized_title=excluded.normalized_title,last_detected=excluded.last_detected",params![game.mod_x_game_id,game.title,crate::detection::identity::normalized_title(&game.title),now]).map_err(|e|e.to_string())?;
        for i in &game.installations {
            tx.execute("INSERT INTO game_installations(id,game_id,source,source_game_id,source_namespace,install_directory,executable_path,launch_uri,installed,last_detected,frameworks) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11) ON CONFLICT(id) DO UPDATE SET game_id=excluded.game_id,source_game_id=excluded.source_game_id,source_namespace=excluded.source_namespace,install_directory=excluded.install_directory,executable_path=excluded.executable_path,launch_uri=excluded.launch_uri,installed=excluded.installed,last_detected=excluded.last_detected,frameworks=excluded.frameworks",params![i.id,game.mod_x_game_id,i.source.as_str(),i.source_game_id,i.source_namespace,i.install_directory,i.executable_path,i.launch_uri,i.installed as i64,i.last_detected,serde_json::to_string(&i.mod_frameworks).unwrap_or_default()]).map_err(|e|e.to_string())?;
            tx.execute("INSERT INTO game_versions(installation_id,game_version,executable_version,last_detected) VALUES(?1,?2,?3,?4) ON CONFLICT(installation_id) DO UPDATE SET game_version=excluded.game_version,executable_version=excluded.executable_version,last_detected=excluded.last_detected",params![i.id,i.game_version,i.executable_version,i.last_detected]).map_err(|e|e.to_string())?;
            if let Some(id) = &i.source_game_id {
                tx.execute("INSERT INTO game_identifiers(game_id,source,source_game_id) VALUES(?1,?2,?3) ON CONFLICT(game_id,source) DO UPDATE SET source_game_id=excluded.source_game_id",params![game.mod_x_game_id,i.source.as_str(),id]).map_err(|e|e.to_string())?;
            }
        }
        let provider = game
            .installations
            .first()
            .map(|i| i.source.as_str())
            .unwrap_or("unknown");
        for (kind, path) in [
            ("cover", game.cover_path.as_ref()),
            ("hero", game.hero_path.as_ref()),
        ] {
            if let Some(path) = path {
                tx.execute("INSERT INTO artwork(game_id,kind,path,provider) VALUES(?1,?2,?3,?4) ON CONFLICT(game_id,kind) DO UPDATE SET path=excluded.path,provider=excluded.provider", params![game.mod_x_game_id,kind,path,provider]).map_err(|e|e.to_string())?;
            }
            else {
                tx.execute("DELETE FROM artwork WHERE game_id=?1 AND kind=?2", params![game.mod_x_game_id,kind]).map_err(|e|e.to_string())?;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

pub fn add_manual(conn: &Connection, game: &DetectedGame) -> Result<(), String> {
    conn.execute("INSERT INTO manual_installations(id,title,executable_path,created_at) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET title=excluded.title,executable_path=excluded.executable_path",params![game.id,game.title,game.executable_path,game.last_detected]).map_err(|e|e.to_string())?;
    Ok(())
}

pub fn manuals(conn: &Connection) -> Vec<(String, String, String, i64)> {
    let Ok(mut stmt) =
        conn.prepare("SELECT id,title,executable_path,created_at FROM manual_installations")
    else {
        return vec![];
    };
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

pub fn hidden_game_ids(conn: &Connection) -> Result<Vec<String>, String> {
    let mut statement = conn
        .prepare("SELECT logical_game_id FROM user_hidden_games ORDER BY hidden_at,logical_game_id")
        .map_err(|error| error.to_string())?;
    statement
        .query_map([], |row| row.get(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<String>, _>>()
        .map_err(|error| error.to_string())
}

pub fn setting(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    match conn.query_row("SELECT value FROM settings WHERE key=?1", [key], |row| {
        row.get(0)
    }) {
        Ok(value) => Ok(Some(value)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn hide_games(conn: &mut Connection, game_ids: &[String]) -> Result<Vec<String>, String> {
    let hidden_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .to_string();
    let transaction = conn.transaction().map_err(|error| error.to_string())?;
    for game_id in game_ids {
        transaction
            .execute(
                "INSERT INTO user_hidden_games(logical_game_id,hidden_at) VALUES(?1,?2) ON CONFLICT(logical_game_id) DO NOTHING",
                params![game_id, hidden_at],
            )
            .map_err(|error| error.to_string())?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    hidden_game_ids(conn)
}

pub fn restore_hidden_game(conn: &Connection, game_id: &str) -> Result<Vec<String>, String> {
    conn.execute(
        "DELETE FROM user_hidden_games WHERE logical_game_id=?1",
        [game_id],
    )
    .map_err(|error| error.to_string())?;
    hidden_game_ids(conn)
}

pub fn restore_all_hidden_games(conn: &mut Connection) -> Result<Vec<String>, String> {
    let transaction = conn.transaction().map_err(|error| error.to_string())?;
    transaction
        .execute("DELETE FROM user_hidden_games", [])
        .map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())?;
    hidden_game_ids(conn)
}

pub fn recent_games(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT game_id FROM recent_games ORDER BY last_used DESC, game_id")
        .map_err(|e| e.to_string())?;
    stmt.query_map([], |row| row.get(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

pub fn record_launch(conn: &Connection, installation_id: &str) -> Result<(), String> {
    // Keep one entry per logical game, even across stores and rapid relaunches.
    conn.execute(
        "INSERT INTO recent_games(game_id, last_used)
         SELECT game_id, MAX(unixepoch(), COALESCE((SELECT MAX(last_used) + 1 FROM recent_games), 0))
         FROM game_installations WHERE id = ?1
         ON CONFLICT(game_id) DO UPDATE SET last_used = excluded.last_used",
        [installation_id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn launch_target(
    conn: &Connection,
    id: &str,
) -> Result<(Option<String>, Option<String>), String> {
    conn.query_row(
        "SELECT executable_path,launch_uri FROM game_installations WHERE id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .map_err(|_| "Game installation not found. Refresh the library and try again.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_history_survives_reopening_and_merges_stores() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.db");
        let conn = open(&path).unwrap();
        conn.execute_batch(
            "INSERT INTO games VALUES ('a','A','a',1), ('b','B','b',1);
             INSERT INTO game_installations(id,game_id,source,install_directory,installed,last_detected)
             VALUES ('steam-a','a','steam','a',1,1), ('gog-a','a','gog','a',1,1), ('steam-b','b','steam','b',1,1);"
        ).unwrap();
        assert!(recent_games(&conn).unwrap().is_empty());
        record_launch(&conn, "steam-a").unwrap();
        record_launch(&conn, "steam-b").unwrap();
        assert_eq!(recent_games(&conn).unwrap(), ["b", "a"]);
        record_launch(&conn, "gog-a").unwrap();
        drop(conn);
        assert_eq!(recent_games(&open(&path).unwrap()).unwrap(), ["a", "b"]);
    }

    fn hidden_database() -> Connection {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE user_hidden_games(logical_game_id TEXT PRIMARY KEY,hidden_at TEXT NOT NULL);",
            )
            .unwrap();
        connection
    }

    #[test]
    fn bulk_hide_is_persistent_and_idempotent() {
        let mut connection = hidden_database();
        hide_games(
            &mut connection,
            &[
                "example-one".into(),
                "example-two".into(),
                "example-one".into(),
            ],
        )
        .unwrap();
        assert_eq!(hidden_game_ids(&connection).unwrap().len(), 2);
    }

    #[test]
    fn restore_one_and_restore_all_only_change_hidden_records() {
        let mut connection = hidden_database();
        hide_games(
            &mut connection,
            &["example-one".into(), "example-two".into()],
        )
        .unwrap();
        assert_eq!(
            restore_hidden_game(&connection, "example-one").unwrap(),
            vec!["example-two"]
        );
        assert!(
            restore_all_hidden_games(&mut connection)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn hidden_game_survives_database_reopen() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "modx-hidden-test-{}-{unique}.db",
            std::process::id()
        ));
        {
            let mut connection = open(&path).unwrap();
            hide_games(&mut connection, &["example-game".into()]).unwrap();
        }
        {
            let connection = open(&path).unwrap();
            assert_eq!(hidden_game_ids(&connection).unwrap(), vec!["example-game"]);
        }
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
        }
    }

    #[test]
    fn setting_is_persisted_with_an_upsert() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);")
            .unwrap();
        assert_eq!(setting(&connection, "theme").unwrap(), None);
        set_setting(&connection, "theme", "system").unwrap();
        set_setting(&connection, "theme", "dark").unwrap();
        set_setting(&connection, "locale", "en-AU").unwrap();
        assert_eq!(
            setting(&connection, "theme").unwrap().as_deref(),
            Some("dark")
        );
        assert_eq!(
            setting(&connection, "locale").unwrap().as_deref(),
            Some("en-AU")
        );
    }

    #[test]
    fn user_cover_is_separate_from_automatic_artwork_and_survives_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("library.db");
        {
            let connection = open(&path).unwrap();
            connection.execute("INSERT INTO games VALUES('game','Game','game',1)", []).unwrap();
            connection.execute("INSERT INTO artwork VALUES('game','cover','automatic.jpg','steam')", []).unwrap();
            set_user_cover(&connection, "game", "user_cover.jpg").unwrap();
            assert_eq!(user_cover(&connection, "game").as_deref(), Some("user_cover.jpg"));
        }
        let connection = open(&path).unwrap();
        assert_eq!(user_cover(&connection, "game").as_deref(), Some("user_cover.jpg"));
        assert_eq!(connection.query_row("SELECT path FROM artwork WHERE game_id='game' AND kind='cover'", [], |row| row.get::<_, String>(0)).unwrap(), "automatic.jpg");
    }
}
