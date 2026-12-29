use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

pub struct SteamProvider;

fn is_game_manifest(app_id: &str, title: &str) -> bool {
    if app_id == "228980" {
        return false;
    }
    let title = title.to_ascii_lowercase();
    ![
        "steamworks common redistributables",
        "proton ",
        "steam linux runtime",
        "steamvr workshop tools",
    ]
    .iter()
    .any(|value| title.contains(value))
}

pub fn parse_value(line: &str) -> Option<String> {
    let mut quoted = line.split('"').filter(|part| !part.trim().is_empty());
    quoted.next()?;
    quoted.next().map(|value| value.replace("\\\\", "\\"))
}

pub fn parse_manifest(content: &str) -> Option<(String, String, String)> {
    let mut app_id = None;
    let mut name = None;
    let mut install_dir = None;
    for line in content.lines() {
        let line = line.trim();
        if line.starts_with("\"appid\"") {
            app_id = parse_value(line);
        } else if line.starts_with("\"name\"") {
            name = parse_value(line);
        } else if line.starts_with("\"installdir\"") {
            install_dir = parse_value(line);
        }
    }
    Some((app_id?, name?, install_dir?))
}

#[cfg(target_os = "windows")]
pub(crate) fn root() -> Option<PathBuf> {
    use winreg::{
        RegKey,
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    };
    let candidates = [
        (HKEY_CURRENT_USER, "Software\\Valve\\Steam", "SteamPath"),
        (
            HKEY_LOCAL_MACHINE,
            "SOFTWARE\\WOW6432Node\\Valve\\Steam",
            "InstallPath",
        ),
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\Valve\\Steam", "InstallPath"),
    ];
    candidates.into_iter().find_map(|(hive, key, value)| {
        RegKey::predef(hive)
            .open_subkey(key)
            .ok()?
            .get_value::<String, _>(value)
            .ok()
            .map(PathBuf::from)
    })
}
#[cfg(not(target_os = "windows"))]
pub(crate) fn root() -> Option<PathBuf> {
    None
}

fn libraries(root: &Path) -> Vec<PathBuf> {
    let mut found = BTreeSet::from([root.to_path_buf()]);
    let vdf = root.join("steamapps/libraryfolders.vdf");
    if let Ok(content) = fs::read_to_string(vdf) {
        for line in content
            .lines()
            .filter(|line| line.trim().starts_with("\"path\""))
        {
            if let Some(path) = parse_value(line.trim()) {
                found.insert(PathBuf::from(path));
            }
        }
    }
    found.into_iter().collect()
}

fn scan_root(root: &Path) -> Vec<DetectedGame> {
    let mut games = Vec::new();
    for library in libraries(root) {
        let steamapps = library.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let filename = entry.file_name().to_string_lossy().to_string();
            if !filename.starts_with("appmanifest_") || !filename.ends_with(".acf") {
                continue;
            }
            let Ok(content) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let Some((app_id, title, install_dir)) = parse_manifest(&content) else {
                continue;
            };
            if !is_game_manifest(&app_id, &title) {
                continue;
            }
            let install = steamapps.join("common").join(install_dir);
            if !install.is_dir() {
                continue;
            }
            let uri = Some(format!("steam://rungameid/{app_id}"));
            games.push(super::game(
                GameSource::Steam,
                Some(app_id),
                title,
                install,
                None,
                uri,
            ));
        }
    }
    games
}

impl GameProvider for SteamProvider {
    fn source(&self) -> GameSource {
        GameSource::Steam
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        Ok(root().map_or_else(Vec::new, |root| scan_root(&root)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_acf() {
        let data = "\"AppState\"\n{\n\"appid\" \"271590\"\n\"name\" \"Grand Theft Auto V\"\n\"installdir\" \"Grand Theft Auto V\"\n}";
        assert_eq!(parse_manifest(data).unwrap().0, "271590");
    }
    #[test]
    fn malformed_acf_is_ignored() {
        assert!(parse_manifest("not a manifest").is_none());
    }
    #[test]
    fn redistributable_manifest_is_not_a_game() {
        assert!(!is_game_manifest(
            "228980",
            "Steamworks Common Redistributables"
        ));
        assert!(is_game_manifest("271590", "Grand Theft Auto V"));
    }
    #[test]
    fn a_new_install_appears_on_the_next_scan() {
        let root = std::env::temp_dir().join(format!("modx-steam-rescan-{}", std::process::id()));
        let steamapps = root.join("steamapps");
        fs::create_dir_all(steamapps.join("common/First")).unwrap();
        fs::write(
            steamapps.join("appmanifest_42.acf"),
            "\"appid\" \"42\"\n\"name\" \"First\"\n\"installdir\" \"First\"",
        )
        .unwrap();
        assert_eq!(scan_root(&root).len(), 1);
        fs::create_dir_all(steamapps.join("common/Second")).unwrap();
        fs::write(
            steamapps.join("appmanifest_43.acf"),
            "\"appid\" \"43\"\n\"name\" \"Second\"\n\"installdir\" \"Second\"",
        )
        .unwrap();
        let next = scan_root(&root);
        assert_eq!(next.len(), 2);
        assert!(next.iter().any(|game| game.title == "Second"));
        fs::remove_dir_all(root).unwrap();
    }
}
