use super::model::{Catalogue, GameManifest, SupportState};
use crate::detection::{
    identity,
    model::{DetectedGame, LogicalGame, TrainerDefinition},
};
use std::{collections::HashSet, path::Path};

#[derive(Clone, Debug)]
pub struct CatalogueMatch {
    pub catalogue_game_id: Option<String>,
    pub support_state: SupportState,
    pub support_reason: Option<String>,
    pub trainer: Option<TrainerDefinition>,
}

impl CatalogueMatch {
    pub fn unknown() -> Self {
        Self {
            catalogue_game_id: None,
            support_state: SupportState::Unknown,
            support_reason: Some("catalogue_record_not_found".into()),
            trainer: None,
        }
    }
}

pub fn match_game(catalogue: &Catalogue, game: &LogicalGame) -> CatalogueMatch {
    let Some(manifest) = find_manifest(catalogue, game) else {
        return CatalogueMatch::unknown();
    };
    resolve_support(manifest, &game.installations)
}

fn find_manifest<'a>(catalogue: &'a Catalogue, game: &LogicalGame) -> Option<&'a GameManifest> {
    for installation in &game.installations {
        let Some(source_id) = &installation.source_game_id else {
            continue;
        };
        if let Some(found) = catalogue.games.iter().find(|candidate| {
            candidate
                .identifiers
                .get(installation.source.as_str())
                .is_some_and(|value| value.eq_ignore_ascii_case(source_id))
        }) {
            return Some(found);
        }
    }

    let executables = game
        .installations
        .iter()
        .filter_map(|installation| installation.executable_path.as_ref())
        .filter_map(|path| Path::new(path).file_name())
        .map(|value| value.to_string_lossy().to_ascii_lowercase())
        .collect::<HashSet<_>>();
    let executable_matches = catalogue
        .games
        .iter()
        .filter(|candidate| {
            candidate
                .executables
                .iter()
                .any(|value| executables.contains(&value.to_ascii_lowercase()))
        })
        .collect::<Vec<_>>();
    if executable_matches.len() == 1 {
        return executable_matches.first().copied();
    }

    if let Some(found) = catalogue
        .games
        .iter()
        .find(|candidate| candidate.game_id == game.mod_x_game_id)
    {
        return Some(found);
    }
    let title = identity::normalized_title(&game.title);
    let title_matches = catalogue
        .games
        .iter()
        .filter(|candidate| identity::normalized_title(&candidate.name) == title)
        .collect::<Vec<_>>();
    if title_matches.len() == 1 {
        Some(title_matches[0])
    } else {
        None
    }
}

fn resolve_support(manifest: &GameManifest, installations: &[DetectedGame]) -> CatalogueMatch {
    let base = || CatalogueMatch {
        catalogue_game_id: Some(manifest.game_id.clone()),
        support_state: manifest.support.state,
        support_reason: manifest.support.reason.clone(),
        trainer: None,
    };
    if manifest.support.state != SupportState::Supported {
        return base();
    }

    let compatible_installations = installations
        .iter()
        .filter(|installation| {
            manifest
                .distributions
                .get(installation.source.as_str())
                .is_none_or(|distribution| distribution.supported)
        })
        .collect::<Vec<_>>();
    if compatible_installations.is_empty() {
        let reason = installations.iter().find_map(|installation| {
            manifest
                .distributions
                .get(installation.source.as_str())
                .and_then(|distribution| distribution.reason.clone())
        });
        return CatalogueMatch {
            support_state: SupportState::IncompatibleStore,
            support_reason: reason.or_else(|| Some("distribution_not_supported".into())),
            ..base()
        };
    }

    let store_compatible = manifest
        .trainers
        .iter()
        .filter(|trainer| {
            trainer.supported_stores.is_empty()
                || compatible_installations.iter().any(|installation| {
                    trainer
                        .supported_stores
                        .iter()
                        .any(|source| source == installation.source.as_str())
                })
        })
        .collect::<Vec<_>>();
    if store_compatible.is_empty() {
        return CatalogueMatch {
            support_state: SupportState::IncompatibleStore,
            support_reason: Some("trainer_not_available_for_distribution".into()),
            ..base()
        };
    }

    let versions = compatible_installations
        .iter()
        .flat_map(|installation| {
            [
                installation.game_version.as_deref(),
                installation.executable_version.as_deref(),
            ]
        })
        .flatten()
        .collect::<HashSet<_>>();
    if let Some(trainer) = store_compatible.iter().find(|trainer| {
        trainer.supported_versions.is_empty()
            || trainer
                .supported_versions
                .iter()
                .any(|supported| versions.contains(supported.as_str()))
    }) {
        return CatalogueMatch {
            trainer: Some(trainer.definition(&manifest.game_id)),
            ..base()
        };
    }
    if versions.is_empty() {
        CatalogueMatch {
            support_state: SupportState::UpdateRequired,
            support_reason: Some("installed_version_unknown".into()),
            ..base()
        }
    } else {
        CatalogueMatch {
            support_state: SupportState::IncompatibleBuild,
            support_reason: Some("installed_build_not_supported".into()),
            ..base()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detection::model::GameSource;
    use std::collections::BTreeMap;

    fn installed(id: &str, title: &str, source_id: Option<&str>) -> LogicalGame {
        LogicalGame {
            mod_x_game_id: id.into(),
            title: title.into(),
            identifiers: BTreeMap::new(),
            installations: vec![DetectedGame {
                id: "installation".into(),
                title: title.into(),
                source: GameSource::Steam,
                source_game_id: source_id.map(str::to_owned),
                source_namespace: None,
                install_directory: String::new(),
                executable_path: Some(format!(r"C:\Games\{title}.exe")),
                launch_uri: None,
                game_version: Some("1.0".into()),
                executable_version: Some("1.0".into()),
                cover_path: None,
                hero_path: None,
                icon_path: None,
                installed: true,
                last_detected: 1,
                mod_frameworks: vec![],
            }],
            catalogue_game_id: None,
            support_state: "unknown".into(),
            support_reason: None,
            cover_path: None,
            hero_path: None,
            trainer: None,
            compatibility: "unknown".into(),
        }
    }

    fn catalogue(state: &str, trainer: &str) -> Catalogue {
        Catalogue::parse_and_validate(&format!(
            r#"{{"schemaVersion":1,"revision":"1","generatedAt":null,"games":[{{"gameId":"example","name":"Example","identifiers":{{"steam":"10"}},"executables":["Example.exe"],"support":{{"state":"{state}","reason":{}}},"distributions":{{"steam":{{"supported":true,"reason":null}}}},"trainers":{trainer},"engine":null}}]}}"#,
            if state == "unsupported" { "\"technical_policy\"" } else { "null" }
        ))
        .unwrap()
    }

    #[test]
    fn bundled_watch_dogs_matches_steam_and_checks_the_installed_build() {
        let catalogue =
            Catalogue::parse_and_validate(include_str!("../../../catalogue/catalogue.json"))
                .unwrap();
        let pack: serde_json::Value =
            serde_json::from_str(include_str!("../../watchdogs/modx.json")).unwrap();
        let mut game = installed("steam-243470", "Watch_Dogs", Some("243470"));
        game.installations[0].executable_path = None;
        game.installations[0].executable_version = None;
        for version in [
            "0, 1, 0, 1",
            pack["file_version"].as_str().unwrap(),
            pack["game_version"].as_str().unwrap(),
        ] {
            game.installations[0].game_version = Some(version.into());
            let result = match_game(&catalogue, &game);
            assert_eq!(result.catalogue_game_id.as_deref(), Some("watch-dogs"));
            assert_eq!(result.support_state, SupportState::Supported);
            assert_eq!(result.trainer.unwrap().game_id, "watch-dogs");
        }
        game.title = "Localized title".into();
        assert!(match_game(&catalogue, &game).trainer.is_some());
        game.installations[0].game_version = Some("9.9".into());
        assert_eq!(
            match_game(&catalogue, &game).support_state,
            SupportState::IncompatibleBuild
        );
        game.installations[0].game_version = None;
        assert_eq!(
            match_game(&catalogue, &game).support_state,
            SupportState::UpdateRequired
        );
        assert_eq!(
            match_game(
                &catalogue,
                &installed("watch-dogs-2", "Watch Dogs 2", Some("447040"))
            )
            .support_state,
            SupportState::Unknown
        );
    }

    #[test]
    fn strong_store_identifier_wins() {
        let result = match_game(
            &catalogue("no_trainer", "[]"),
            &installed("other", "Other", Some("10")),
        );
        assert_eq!(result.catalogue_game_id.as_deref(), Some("example"));
        assert_eq!(result.support_state, SupportState::NoTrainer);
    }

    #[test]
    fn unknown_game_is_not_called_unsupported() {
        let result = match_game(
            &catalogue("no_trainer", "[]"),
            &installed("missing", "Missing", None),
        );
        assert_eq!(result.support_state, SupportState::Unknown);
    }

    #[test]
    fn explicit_catalogue_state_is_authoritative() {
        let result = match_game(
            &catalogue("unsupported", "[]"),
            &installed("example", "Example", None),
        );
        assert_eq!(result.support_state, SupportState::Unsupported);
    }

    #[test]
    fn supported_build_exposes_catalogue_trainer() {
        let trainers = r#"[{"trainerVersion":"1","supportedVersions":["1.0"],"supportedStores":["steam"],"executables":["Example.exe"],"features":[],"backend":"table","packageId":null,"downloadUrl":null,"sha256":null}]"#;
        let result = match_game(
            &catalogue("supported", trainers),
            &installed("example", "Example", None),
        );
        assert_eq!(result.support_state, SupportState::Supported);
        assert!(result.trainer.is_some());
    }

    #[test]
    fn incompatible_distribution_is_distinct_from_game_support() {
        let trainers = r#"[{"trainerVersion":"1","supportedVersions":[],"supportedStores":["steam"],"executables":["Example.exe"],"features":[],"backend":"table","packageId":null,"downloadUrl":null,"sha256":null}]"#;
        let mut data = catalogue("supported", trainers);
        data.games[0]
            .distributions
            .get_mut("steam")
            .unwrap()
            .supported = false;
        let result = match_game(&data, &installed("example", "Example", None));
        assert_eq!(result.support_state, SupportState::IncompatibleStore);
    }

    #[test]
    fn incompatible_build_is_distinct_from_game_support() {
        let trainers = r#"[{"trainerVersion":"1","supportedVersions":["2.0"],"supportedStores":["steam"],"executables":["Example.exe"],"features":[],"backend":"table","packageId":null,"downloadUrl":null,"sha256":null}]"#;
        let result = match_game(
            &catalogue("supported", trainers),
            &installed("example", "Example", None),
        );
        assert_eq!(result.support_state, SupportState::IncompatibleBuild);
    }
}
