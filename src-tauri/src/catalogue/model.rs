use crate::detection::model::{TrainerDefinition, TrainerFeature};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

pub const SUPPORTED_SCHEMA_VERSION: u32 = 1;
const SOURCES: &[&str] = &[
    "steam",
    "epic",
    "gog",
    "ubisoft",
    "ea",
    "xbox",
    "microsoft-store",
    "battlenet",
    "rockstar",
    "custom",
];

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalogue {
    pub schema_version: u32,
    pub revision: String,
    pub generated_at: Option<String>,
    pub games: Vec<GameManifest>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameManifest {
    pub game_id: String,
    pub name: String,
    #[serde(default)]
    pub identifiers: BTreeMap<String, String>,
    #[serde(default)]
    pub executables: Vec<String>,
    pub support: SupportDeclaration,
    #[serde(default)]
    pub distributions: BTreeMap<String, DistributionSupport>,
    #[serde(default)]
    pub trainers: Vec<CatalogueTrainer>,
    pub engine: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportDeclaration {
    pub state: SupportState,
    pub reason: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SupportState {
    Supported,
    Unsupported,
    NoTrainer,
    Unknown,
    IncompatibleBuild,
    IncompatibleStore,
    UpdateRequired,
}

impl SupportState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Supported => "supported",
            Self::Unsupported => "unsupported",
            Self::NoTrainer => "no-trainer",
            Self::Unknown => "unknown",
            Self::IncompatibleBuild => "incompatible-build",
            Self::IncompatibleStore => "incompatible-store",
            Self::UpdateRequired => "update-required",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DistributionSupport {
    pub supported: bool,
    pub reason: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogueTrainer {
    pub trainer_version: String,
    #[serde(default)]
    pub supported_versions: Vec<String>,
    #[serde(default)]
    pub supported_stores: Vec<String>,
    #[serde(default)]
    pub executables: Vec<String>,
    #[serde(default)]
    pub features: Vec<TrainerFeature>,
    pub backend: Option<String>,
    pub package_id: Option<String>,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
}

impl CatalogueTrainer {
    pub fn definition(&self, game_id: &str) -> TrainerDefinition {
        TrainerDefinition {
            game_id: game_id.to_owned(),
            trainer_version: self.trainer_version.clone(),
            supported_versions: self.supported_versions.clone(),
            features: self.features.clone(),
            package_id: self.package_id.clone(),
            download_url: self.download_url.clone(),
            sha256: self.sha256.clone(),
        }
    }
}

impl Catalogue {
    pub fn parse_and_validate(json: &str) -> Result<Self, String> {
        let value: Self = serde_json::from_str(json)
            .map_err(|error| format!("Catalogue JSON is invalid: {error}"))?;
        value.validate()?;
        Ok(value)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version != SUPPORTED_SCHEMA_VERSION {
            return Err(format!(
                "Unsupported catalogue schema {}",
                self.schema_version
            ));
        }
        if self.revision.trim().is_empty() || self.games.is_empty() {
            return Err("Catalogue revision and games are required".into());
        }
        let mut game_ids = HashSet::new();
        let mut store_ids = HashSet::new();
        for game in &self.games {
            if game.game_id.is_empty()
                || !game.game_id.chars().all(|character| {
                    character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
                })
                || !game_ids.insert(game.game_id.as_str())
            {
                return Err(format!("Invalid or duplicate gameId: {}", game.game_id));
            }
            if game.name.trim().is_empty() {
                return Err(format!("{} has no display name", game.game_id));
            }
            if game.support.state == SupportState::Supported && game.trainers.is_empty() {
                return Err(format!(
                    "{} is supported but has no trainer definition",
                    game.game_id
                ));
            }
            if game.support.state == SupportState::Unsupported
                && game
                    .support
                    .reason
                    .as_deref()
                    .unwrap_or_default()
                    .is_empty()
            {
                return Err(format!("{} needs an unsupported reason", game.game_id));
            }
            for (source, id) in &game.identifiers {
                if !SOURCES.contains(&source.as_str()) || id.trim().is_empty() {
                    return Err(format!("{} has an invalid store identifier", game.game_id));
                }
                if !store_ids.insert((source.as_str(), id.to_ascii_lowercase())) {
                    return Err(format!("Duplicate {source} identifier {id}"));
                }
            }
            for source in game.distributions.keys() {
                if !SOURCES.contains(&source.as_str()) {
                    return Err(format!("{} has an invalid distribution", game.game_id));
                }
            }
            for executable in &game.executables {
                if !valid_executable(executable) {
                    return Err(format!("{} has an invalid executable", game.game_id));
                }
            }
            for trainer in &game.trainers {
                if trainer.trainer_version.trim().is_empty()
                    || trainer
                        .supported_stores
                        .iter()
                        .any(|source| !SOURCES.contains(&source.as_str()))
                    || trainer
                        .executables
                        .iter()
                        .any(|value| !valid_executable(value))
                    || trainer.sha256.as_ref().is_some_and(|value| {
                        value.len() != 64
                            || !value.chars().all(|character| character.is_ascii_hexdigit())
                    })
                {
                    return Err(format!("{} has an invalid trainer", game.game_id));
                }
            }
        }
        Ok(())
    }
}

fn valid_executable(value: &str) -> bool {
    !value.is_empty()
        && value.to_ascii_lowercase().ends_with(".exe")
        && !value.contains(['/', '\\'])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_supported_manifest_without_trainer() {
        let json = r#"{"schemaVersion":1,"revision":"1","generatedAt":null,"games":[{"gameId":"example","name":"Example","identifiers":{},"executables":["Example.exe"],"support":{"state":"supported","reason":null},"distributions":{},"trainers":[],"engine":null}]}"#;
        assert!(Catalogue::parse_and_validate(json).is_err());
    }

    #[test]
    fn accepts_explicit_no_trainer_state() {
        let json = r#"{"schemaVersion":1,"revision":"1","generatedAt":null,"games":[{"gameId":"example","name":"Example","identifiers":{"steam":"1"},"executables":["Example.exe"],"support":{"state":"no_trainer","reason":"not_available"},"distributions":{"steam":{"supported":true,"reason":null}},"trainers":[],"engine":null}]}"#;
        assert!(Catalogue::parse_and_validate(json).is_ok());
    }
}
