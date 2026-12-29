use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum GameSource {
    Steam,
    Epic,
    Gog,
    Ubisoft,
    Ea,
    Xbox,
    MicrosoftStore,
    Battlenet,
    Rockstar,
    Custom,
}

impl GameSource {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Steam => "steam",
            Self::Epic => "epic",
            Self::Gog => "gog",
            Self::Ubisoft => "ubisoft",
            Self::Ea => "ea",
            Self::Xbox => "xbox",
            Self::MicrosoftStore => "microsoft-store",
            Self::Battlenet => "battlenet",
            Self::Rockstar => "rockstar",
            Self::Custom => "custom",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedGame {
    pub id: String,
    pub title: String,
    pub source: GameSource,
    pub source_game_id: Option<String>,
    pub source_namespace: Option<String>,
    pub install_directory: String,
    pub executable_path: Option<String>,
    pub launch_uri: Option<String>,
    pub game_version: Option<String>,
    pub executable_version: Option<String>,
    pub cover_path: Option<String>,
    pub hero_path: Option<String>,
    pub icon_path: Option<String>,
    pub installed: bool,
    pub last_detected: i64,
    pub mod_frameworks: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainerFeature {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub feature_type: String,
    pub default_hotkey: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainerDefinition {
    pub game_id: String,
    pub trainer_version: String,
    #[serde(default)]
    pub supported_versions: Vec<String>,
    #[serde(default)]
    pub features: Vec<TrainerFeature>,
    pub package_id: Option<String>,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogicalGame {
    pub mod_x_game_id: String,
    pub title: String,
    pub identifiers: BTreeMap<String, String>,
    pub installations: Vec<DetectedGame>,
    pub catalogue_game_id: Option<String>,
    pub support_state: String,
    pub support_reason: Option<String>,
    pub cover_path: Option<String>,
    pub hero_path: Option<String>,
    pub trainer: Option<TrainerDefinition>,
    pub compatibility: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub source: String,
    pub count: usize,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub games: Vec<LogicalGame>,
    pub providers: Vec<ProviderStatus>,
    pub installation_count: usize,
    pub unique_game_count: usize,
    pub scanned_at: i64,
}
