use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use serde::Deserialize;
use std::{fs, path::PathBuf};

pub struct EpicProvider;
#[derive(Deserialize)]
struct Manifest {
    #[serde(rename = "AppName")]
    app_name: Option<String>,
    #[serde(rename = "CatalogItemId")]
    catalog_item_id: Option<String>,
    #[serde(rename = "CatalogNamespace")]
    catalog_namespace: Option<String>,
    #[serde(rename = "DisplayName")]
    display_name: Option<String>,
    #[serde(rename = "InstallLocation")]
    install_location: Option<String>,
    #[serde(rename = "LaunchExecutable")]
    launch_executable: Option<String>,
    #[serde(rename = "MainGameAppName")]
    main_game_app_name: Option<String>,
    #[serde(rename = "bIsApplication")]
    is_application: Option<bool>,
}
fn parse_manifest(data: &str) -> Option<Manifest> {
    serde_json::from_str(data).ok()
}
impl GameProvider for EpicProvider {
    fn source(&self) -> GameSource {
        GameSource::Epic
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        let root = PathBuf::from(
            std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".into()),
        )
        .join(r"Epic\EpicGamesLauncher\Data\Manifests");
        let Ok(entries) = fs::read_dir(root) else {
            return Ok(Vec::new());
        };
        let mut games = Vec::new();
        for entry in entries.flatten().filter(|e| {
            e.path()
                .extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("item"))
        }) {
            let Ok(data) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let Some(m) = parse_manifest(&data) else {
                continue;
            };
            let (Some(id), Some(title), Some(location)) =
                (m.app_name, m.display_name, m.install_location)
            else {
                continue;
            };
            if m.is_application == Some(false)
                || m.main_game_app_name
                    .as_ref()
                    .is_some_and(|main| !main.is_empty() && main != &id)
            {
                continue;
            }
            let install = PathBuf::from(location);
            if !install.is_dir() {
                continue;
            }
            let exe = m.launch_executable.map(|x| {
                let p = PathBuf::from(x);
                if p.is_absolute() { p } else { install.join(p) }
            });
            let source_id = m
                .catalog_item_id
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| id.clone());
            let mut game = super::game(
                GameSource::Epic,
                Some(source_id),
                title,
                install,
                exe,
                Some(format!(
                    "com.epicgames.launcher://apps/{id}?action=launch&silent=true"
                )),
            );
            game.source_namespace = m.catalog_namespace.filter(|value| !value.is_empty());
            games.push(game);
        }
        Ok(games)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_current_epic_manifest_identity() {
        let manifest = parse_manifest(r#"{"AppName":"LaunchId","CatalogItemId":"CatalogId","CatalogNamespace":"Namespace","DisplayName":"Example","InstallLocation":"D:\\Example","LaunchExecutable":"Game.exe","bIsApplication":true}"#).unwrap();
        assert_eq!(manifest.catalog_item_id.as_deref(), Some("CatalogId"));
        assert_eq!(manifest.catalog_namespace.as_deref(), Some("Namespace"));
        assert_eq!(manifest.display_name.as_deref(), Some("Example"));
    }
    #[test]
    fn malformed_manifest_is_ignored() {
        assert!(parse_manifest("{").is_none());
    }
}
