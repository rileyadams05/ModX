use super::{
    artwork, database, identity,
    model::{DetectedGame, GameSource, LibrarySnapshot, LogicalGame, ProviderStatus},
    provider::GameProvider,
    providers,
};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

fn paths(app: &tauri::AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let root = app
        .path()
        .local_data_dir()
        .map_err(|e| e.to_string())?
        .join("ModX");
    Ok((root.join("modx.db"), root.join("Cache").join("Artwork")))
}
fn group_games(detected: Vec<DetectedGame>) -> BTreeMap<String, Vec<DetectedGame>> {
    let mut grouped = BTreeMap::new();
    for game in detected {
        grouped
            .entry(identity::identity(&game))
            .or_insert_with(Vec::new)
            .push(game);
    }
    grouped
}

fn preferred_user_cover(conn: &rusqlite::Connection, game_id: &str) -> Option<String> {
    database::user_cover(conn, game_id)
        .filter(|path| artwork::user_cover_valid(Path::new(path)))
}

pub fn scan(app: &tauri::AppHandle) -> Result<LibrarySnapshot, String> {
    scan_inner(app, false)
}

pub fn refresh_artwork(app: &tauri::AppHandle) -> Result<LibrarySnapshot, String> {
    scan_inner(app, true)
}

fn scan_inner(app: &tauri::AppHandle, force_artwork: bool) -> Result<LibrarySnapshot, String> {
    let (db_path, art_root) = paths(app)?;
    let mut conn = database::open(&db_path)?;
    database::begin_scan(&conn)?;
    let providers: Vec<Box<dyn GameProvider>> = vec![
        Box::new(providers::steam::SteamProvider),
        Box::new(providers::epic::EpicProvider),
        Box::new(providers::gog::GogProvider),
        Box::new(providers::ubisoft::UbisoftProvider),
        Box::new(providers::xbox::XboxProvider),
        Box::new(providers::battlenet::BattleNetProvider),
        Box::new(providers::registry_launchers::RegistryLauncherProvider::ea()),
        Box::new(providers::registry_launchers::RegistryLauncherProvider::rockstar()),
    ];
    eprintln!("[Library] Starting scan");
    let mut detected = Vec::new();
    let mut statuses = Vec::new();
    for provider in providers {
        let source = provider.source().as_str().to_string();
        match provider.scan() {
            Ok(mut games) => {
                eprintln!("[{source}] Detected {} games", games.len());
                statuses.push(ProviderStatus {
                    source,
                    count: games.len(),
                    error: None,
                });
                detected.append(&mut games)
            }
            Err(error) => {
                eprintln!("[{source}] Scan failed: {error}");
                statuses.push(ProviderStatus {
                    source,
                    count: 0,
                    error: Some(error),
                })
            }
        }
    }
    for (id, title, exe, created) in database::manuals(&conn) {
        let p = PathBuf::from(&exe);
        detected.push(DetectedGame {
            id,
            title,
            source: GameSource::Custom,
            source_game_id: None,
            source_namespace: None,
            install_directory: p.parent().unwrap_or(Path::new("")).to_string_lossy().into(),
            executable_path: Some(exe),
            launch_uri: None,
            game_version: super::executable::version(Some(&p)),
            executable_version: super::executable::version(Some(&p)),
            cover_path: None,
            hero_path: None,
            icon_path: None,
            installed: p.is_file(),
            last_detected: created,
            mod_frameworks: super::framework::detect(p.parent().unwrap_or(Path::new(""))),
        })
    }
    let grouped = group_games(detected);
    let mut all_games = Vec::new();
    for (id, mut installs) in grouped {
        installs.sort_by_key(|x| x.source.as_str());
        let title = installs[0].title.clone();
        let identifiers = installs
            .iter()
            .filter_map(|x| Some((x.source.as_str().into(), x.source_game_id.clone()?)))
            .collect();
        all_games.push(LogicalGame {
            mod_x_game_id: id,
            title,
            identifiers,
            installations: installs,
            catalogue_game_id: None,
            support_state: "unknown".into(),
            support_reason: None,
            cover_path: None,
            hero_path: None,
            trainer: None,
            compatibility: "unsupported".into(),
        });
    }

    // Keep store/build matching, but only expose author-bundled trainer definitions.
    let catalogue = crate::catalogue::CatalogueService::load(&conn)?;
    let built_in = crate::catalogue::model::Catalogue::parse_and_validate(include_str!(
        "../../../catalogue/catalogue.json"
    ))?;
    for game in &mut all_games {
        let bundled = crate::catalogue::matcher::match_game(&built_in, game);
        // Keep native build mismatches visible even with an older cached catalogue.
        let catalogue_match = if bundled.trainer.is_some()
            || bundled.catalogue_game_id.as_deref() == Some("watch-dogs")
        {
            bundled
        } else {
            let mut metadata = catalogue.match_game(game);
            metadata.trainer = None;
            metadata
        };
        game.catalogue_game_id = catalogue_match.catalogue_game_id;
        game.support_state = catalogue_match.support_state.as_str().into();
        game.support_reason = catalogue_match.support_reason;
        game.trainer = catalogue_match.trainer;
        game.compatibility = game.support_state.clone();
        eprintln!(
            "[Catalogue] {} -> {} ({})",
            game.title,
            game.support_state,
            game.catalogue_game_id.as_deref().unwrap_or("unmatched")
        );
    }

    // Artwork lookups are independent per game. Bound concurrency so a slow
    // storefront cannot hold up every other card on a library refresh.
    for group in all_games.chunks_mut(4) {
        std::thread::scope(|scope| {
            let jobs: Vec<_> = group.iter_mut().map(|game| {
                let user_cover = preferred_user_cover(&conn, &game.mod_x_game_id);
                let art_root = &art_root;
                scope.spawn(move || {
                    let art = if let Some(path) = user_cover {
                        for installation in &mut game.installations { installation.cover_path = Some(path.clone()); }
                        artwork::ArtworkSet { cover: Some(path), ..Default::default() }
                    } else {
                        artwork::resolve(&game.mod_x_game_id, &mut game.installations, art_root, force_artwork)
                    };
                    game.cover_path = art.cover;
                    game.hero_path = art.hero;
                })
            }).collect();
            for job in jobs { let _ = job.join(); }
        });
    }

    database::persist(&mut conn, &all_games)?;
    let games = all_games;
    let installation_count = games.iter().map(|g| g.installations.len()).sum();
    let scanned_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    eprintln!(
        "[Library] Scan complete: {installation_count} installations, {} unique games",
        games.len()
    );
    Ok(LibrarySnapshot {
        unique_game_count: games.len(),
        installation_count,
        games,
        providers: statuses,
        scanned_at,
    })
}

pub fn set_user_cover(app: &tauri::AppHandle, game_id: String, source: String) -> Result<LibrarySnapshot, String> {
    let (db, artwork_root) = paths(app)?;
    let connection = database::open(&db)?;
    let exists: bool = connection.query_row("SELECT EXISTS(SELECT 1 FROM games WHERE id=?1)", [&game_id], |row| row.get(0)).map_err(|e| e.to_string())?;
    if !exists { return Err("Game is not in the library".into()); }
    let path = artwork::save_user_cover(&artwork_root, &game_id, Path::new(&source))?;
    database::set_user_cover(&connection, &game_id, &path)?;
    drop(connection);
    scan(app)
}

pub fn add_manual_game(
    app: &tauri::AppHandle,
    executable_path: String,
) -> Result<LibrarySnapshot, String> {
    let path = PathBuf::from(executable_path);
    if !path.is_file() {
        return Err("Choose an existing game file.".into());
    }
    let title = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .replace(['_', '-'], " ");
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let game_id = emulator_game_id(&path, &title);
    let game = providers::game(
        GameSource::Custom,
        Some(game_id),
        title,
        path.parent().unwrap_or(Path::new("")).to_path_buf(),
        Some(path),
        None,
    );
    let (db, _) = paths(app)?;
    database::add_manual(
        &database::open(&db)?,
        &DetectedGame {
            last_detected: now,
            ..game
        },
    )?;
    scan(app)
}

fn emulator_game_id(path: &Path, title: &str) -> String {
    if path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("xbe")) {
        if let Some(title_id) = xbox_xbe_title_id(path) {
            return title_id;
        }
    }
    if let Some(title_id) = filename_game_id(path) {
        return title_id;
    }
    if path.extension().is_some_and(|extension| ["iso", "gcm"].iter().any(|known| extension.eq_ignore_ascii_case(known))) {
        if let Some(disc_id) = gamecube_disc_id(path) {
            return disc_id;
        }
        if let Some(serial) = sony_disc_serial(path) {
            return serial;
        }
    }
    let id = super::identity::slug(title);
    if id.is_empty() { "unknown-game".into() } else { id }
}

fn filename_game_id(path: &Path) -> Option<String> {
    let stem = path.file_stem()?.to_string_lossy();
    let bytes = stem.as_bytes();
    for start in 0..bytes.len() {
        if start + 16 <= bytes.len() {
            let candidate = &bytes[start..start + 16];
            if candidate.starts_with(b"0100") && candidate.iter().all(u8::is_ascii_hexdigit)
                && (start == 0 || !bytes[start - 1].is_ascii_hexdigit())
                && (start + 16 == bytes.len() || !bytes[start + 16].is_ascii_hexdigit()) {
                return Some(String::from_utf8_lossy(candidate).to_ascii_lowercase());
            }
        }
        if start + 4 > bytes.len() || !bytes[start..start + 4].iter().all(u8::is_ascii_alphabetic) { continue; }
        let prefix = String::from_utf8_lossy(&bytes[start..start + 4]).to_ascii_uppercase();
        if !["SLUS", "SLES", "SCUS", "SCES", "SLPM", "SLPS", "SCAJ", "SCPS", "ULUS", "ULES", "UCUS", "UCES", "NPJH", "NPEH", "CUSA", "BLES", "BLUS", "BCUS", "BCES", "PPSA", "PPSB"].contains(&prefix.as_str()) { continue; }
        let mut cursor = start + 4;
        while cursor < bytes.len() && matches!(bytes[cursor], b'_' | b'-' | b' ') { cursor += 1; }
        let digits_start = cursor;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && cursor - digits_start < 6 { cursor += 1; }
        if cursor - digits_start < 3 { continue; }
        if cursor < bytes.len() && bytes[cursor] == b'.' {
            let decimal_start = cursor + 1;
            cursor = decimal_start;
            while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && cursor - decimal_start < 2 { cursor += 1; }
            if cursor - decimal_start != 2 { continue; }
        }
        return Some(String::from_utf8_lossy(&bytes[start..cursor]).to_ascii_lowercase().replace(['_', ' '], "-"));
    }
    None
}

fn gamecube_disc_id(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).ok()?;
    let mut id = [0u8; 6];
    file.read_exact(&mut id).ok()?;
    if !id.iter().all(u8::is_ascii_alphanumeric) { return None; }
    Some(String::from_utf8_lossy(&id).to_ascii_lowercase())
}

fn sony_disc_serial(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).ok()?;
    let mut data = vec![0u8; 32 * 1024 * 1024];
    let count = file.read(&mut data).ok()?;
    data.truncate(count);
    let text = String::from_utf8_lossy(&data);
    let upper = text.to_ascii_uppercase();
    let bytes = upper.as_bytes();
    for start in 0..bytes.len().saturating_sub(4) {
        let prefix = &bytes[start..start + 4];
        if prefix != b"SLUS" && prefix != b"SLES" && prefix != b"SCUS" && prefix != b"SCES"
            && prefix != b"SLPM" && prefix != b"SLPS" && prefix != b"SCAJ" && prefix != b"SCPS"
            && prefix != b"SLKA" && prefix != b"SCCS" { continue; }
        let mut cursor = start + 4;
        if cursor < bytes.len() && matches!(bytes[cursor], b'_' | b'-' | b' ') { cursor += 1; }
        let number_start = cursor;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && cursor - number_start < 3 { cursor += 1; }
        if cursor - number_start != 3 || cursor >= bytes.len() || bytes[cursor] != b'.' { continue; }
        cursor += 1;
        let region_start = cursor;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && cursor - region_start < 2 { cursor += 1; }
        if cursor - region_start == 2 {
            return Some(String::from_utf8_lossy(&bytes[start..cursor]).to_ascii_lowercase().replace('_', "-"));
        }
    }
    None
}

fn xbox_xbe_title_id(path: &Path) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let mut header = [0u8; 0x11c];
    file.read_exact(&mut header).ok()?;
    if &header[0..4] != b"XBEH" { return None; }
    let base_address = u32::from_le_bytes(header[0x104..0x108].try_into().ok()?);
    let certificate_address = u32::from_le_bytes(header[0x118..0x11c].try_into().ok()?);
    let certificate_offset = certificate_address.checked_sub(base_address)? as u64;
    file.seek(SeekFrom::Start(certificate_offset.checked_add(8)?)).ok()?;
    let mut title_id = [0u8; 4];
    file.read_exact(&mut title_id).ok()?;
    Some(format!("{:08x}", u32::from_le_bytes(title_id)))
}

pub fn launch_installation(app: &tauri::AppHandle, installation_id: String) -> Result<(), String> {
    let (db, _) = paths(app)?;
    let (exe, uri) = database::launch_target(&database::open(&db)?, &installation_id)?;
    if let Some(uri) = uri {
        Command::new("explorer.exe")
            .arg(uri)
            .spawn()
            .map_err(|e| format!("Could not open the launcher: {e}"))?;
    } else if let Some(exe) = exe {
        let p = PathBuf::from(exe);
        if p.extension().is_some_and(|extension| !extension.eq_ignore_ascii_case("exe")) {
            Command::new("explorer.exe")
                .arg(&p)
                .spawn()
                .map_err(|e| format!("Could not open the selected game file: {e}"))?;
        } else {
            let mut c = Command::new(&p);
            if let Some(parent) = p.parent() {
                c.current_dir(parent);
            }
            c.spawn()
                .map_err(|e| format!("Could not launch the game: {e}"))?;
        }
    } else {
        return Err("This installation has no launch target.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detected(source: GameSource, version: Option<&str>) -> DetectedGame {
        DetectedGame {
            id: format!("{}:1", source.as_str()),
            title: "Example Game".into(),
            source,
            source_game_id: Some("1".into()),
            source_namespace: None,
            install_directory: r"C:\Games\Example".into(),
            executable_path: None,
            launch_uri: None,
            game_version: version.map(str::to_owned),
            executable_version: version.map(str::to_owned),
            cover_path: None,
            hero_path: None,
            icon_path: None,
            installed: true,
            last_detected: 1,
            mod_frameworks: vec![],
        }
    }

    #[test]
    fn duplicate_store_installs_become_one_game() {
        let grouped = group_games(vec![
            detected(GameSource::Steam, None),
            detected(GameSource::Gog, None),
        ]);
        assert_eq!(grouped.len(), 1);
        assert_eq!(grouped.values().next().unwrap().len(), 2);
    }

    #[test]
    fn explicit_cover_remains_preferred_on_refresh_and_reopen() {
        let root = tempfile::tempdir().unwrap();
        let db_path = root.path().join("library.db");
        let source = root.path().join("selected.jpg");
        image::RgbImage::new(400, 600).save(&source).unwrap();
        let cover = artwork::save_user_cover(root.path(), "example", &source).unwrap();
        {
            let connection = database::open(&db_path).unwrap();
            database::set_user_cover(&connection, "example", &cover).unwrap();
            assert_eq!(preferred_user_cover(&connection, "example").as_deref(), Some(cover.as_str()));
        }
        let connection = database::open(&db_path).unwrap();
        assert_eq!(preferred_user_cover(&connection, "example").as_deref(), Some(cover.as_str()));
    }
}
