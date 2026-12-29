use super::{cache, matcher, model::Catalogue};
use crate::detection::model::LogicalGame;
use reqwest::blocking::Client;
use rusqlite::Connection;
use serde::Deserialize;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;

const CATALOGUE_URL: &str = "https://modx.vortex-prime-emu.com/catalogue";
const MAX_CATALOGUE_BYTES: usize = 5 * 1024 * 1024;

pub struct CatalogueService {
    catalogue: Catalogue,
}

impl CatalogueService {
    pub fn load(conn: &Connection) -> Result<Self, String> {
        cache::initialize(conn)?;
        let catalogue = cache::load(conn).unwrap_or(Catalogue::parse_and_validate(include_str!(
            "../../../catalogue/catalogue.json"
        ))?);
        Ok(Self { catalogue })
    }

    pub fn match_game(&self, game: &LogicalGame) -> super::CatalogueMatch {
        matcher::match_game(&self.catalogue, game)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionResponse {
    schema_version: u32,
    revision: String,
}

pub fn refresh_remote(app: &tauri::AppHandle) -> Result<bool, String> {
    let db_path = app
        .path()
        .local_data_dir()
        .map_err(|error| error.to_string())?
        .join("ModX")
        .join("modx.db");
    let conn = crate::detection::database::open(&db_path)?;
    let current = CatalogueService::load(&conn)?.catalogue;
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(10))
        .user_agent(format!("ModX/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| error.to_string())?;
    let version = match client.get(format!("{CATALOGUE_URL}/version")).send() {
        Ok(response) if response.status().is_success() => response
            .json::<VersionResponse>()
            .map_err(|error| format!("Catalogue version response is invalid: {error}"))?,
        Ok(response) => {
            eprintln!("[Catalogue] Version check returned {}", response.status());
            return Ok(false);
        }
        Err(error) => {
            eprintln!("[Catalogue] Version check unavailable: {error}");
            return Ok(false);
        }
    };
    if version.schema_version != current.schema_version
        || !revision_is_newer(&version.revision, &current.revision)
    {
        return Ok(false);
    }
    let response = match client.get(CATALOGUE_URL).send() {
        Ok(response) if response.status().is_success() => response,
        Ok(response) => {
            eprintln!("[Catalogue] Download returned {}", response.status());
            return Ok(false);
        }
        Err(error) => {
            eprintln!("[Catalogue] Download unavailable: {error}");
            return Ok(false);
        }
    };
    if !response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json"))
        || response
            .content_length()
            .is_some_and(|length| length as usize > MAX_CATALOGUE_BYTES)
    {
        return Err("Catalogue response has an invalid content type or size".into());
    }
    let bytes = response.bytes().map_err(|error| error.to_string())?;
    if bytes.len() > MAX_CATALOGUE_BYTES {
        return Err("Catalogue response is too large".into());
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| "Catalogue response is not UTF-8 JSON".to_string())?;
    let catalogue = Catalogue::parse_and_validate(text)?;
    if catalogue.revision != version.revision {
        return Err("Catalogue revision changed during download".into());
    }
    cache::save(&conn, &catalogue, now())?;
    eprintln!("[Catalogue] Updated to revision {}", catalogue.revision);
    Ok(true)
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn revision_is_newer(candidate: &str, current: &str) -> bool {
    fn parts(value: &str) -> Option<Vec<u64>> {
        let parts = value
            .split(|character: char| !character.is_ascii_digit())
            .filter(|part| !part.is_empty())
            .map(str::parse)
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        (!parts.is_empty()).then_some(parts)
    }

    let (Some(mut candidate), Some(mut current)) = (parts(candidate), parts(current)) else {
        return false;
    };
    let length = candidate.len().max(current.len());
    candidate.resize(length, 0);
    current.resize(length, 0);
    candidate > current
}

#[cfg(test)]
mod tests {
    use super::revision_is_newer;

    #[test]
    fn downloads_only_strictly_newer_revisions() {
        assert!(revision_is_newer("2026-09-17.1", "2026-09-16.9"));
        assert!(revision_is_newer("2", "1"));
        assert!(!revision_is_newer("1.2", "1.2.0"));
        assert!(!revision_is_newer("1", "2"));
        assert!(!revision_is_newer("latest", "1"));
    }
}
