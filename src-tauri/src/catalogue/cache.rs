use super::model::Catalogue;
use rusqlite::{Connection, OptionalExtension, params};

pub fn initialize(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS catalogue_cache(
            singleton INTEGER PRIMARY KEY CHECK(singleton=1),
            schema_version INTEGER NOT NULL,
            revision TEXT NOT NULL,
            downloaded_at INTEGER NOT NULL,
            document_json TEXT NOT NULL
        );",
    )
    .map_err(|error| error.to_string())
}

pub fn load(conn: &Connection) -> Option<Catalogue> {
    initialize(conn).ok()?;
    let json = conn
        .query_row(
            "SELECT document_json FROM catalogue_cache WHERE singleton=1",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()?;
    Catalogue::parse_and_validate(&json).ok()
}

pub fn save(conn: &Connection, catalogue: &Catalogue, now: i64) -> Result<(), String> {
    initialize(conn)?;
    let json = serde_json::to_string(catalogue).map_err(|error| error.to_string())?;
    conn.execute(
        "INSERT INTO catalogue_cache(singleton,schema_version,revision,downloaded_at,document_json)
         VALUES(1,?1,?2,?3,?4)
         ON CONFLICT(singleton) DO UPDATE SET
           schema_version=excluded.schema_version,
           revision=excluded.revision,
           downloaded_at=excluded.downloaded_at,
           document_json=excluded.document_json",
        params![catalogue.schema_version, catalogue.revision, now, json],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalogue_replacement_is_transactional_at_one_row() {
        let conn = Connection::open_in_memory().unwrap();
        let first =
            Catalogue::parse_and_validate(include_str!("../../../catalogue/catalogue.json"))
                .unwrap();
        save(&conn, &first, 1).unwrap();
        save(&conn, &first, 2).unwrap();
        assert_eq!(load(&conn).unwrap().revision, first.revision);
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM catalogue_cache", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
