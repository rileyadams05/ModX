use tauri::Manager;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};

mod watchdogs;
mod overlay;
mod catalogue;
mod community;
mod detection;
#[cfg(target_os = "windows")]
mod windows_icon;

#[cfg(target_os = "windows")]
pub(crate) fn open_external_url(url: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let operation = "open\0".encode_utf16().collect::<Vec<_>>();
    let target = format!("{url}\0").encode_utf16().collect::<Vec<_>>();
    // SAFETY: Both strings are valid, null-terminated UTF-16 buffers that remain alive
    // for the duration of the synchronous ShellExecuteW call.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        Err(format!(
            "Windows could not open the default browser (ShellExecute error {}).",
            result as isize
        ))
    } else {
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn open_external_url(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the default browser: {error}"))
}

#[tauri::command]
fn frontend_ready(app: tauri::AppHandle) -> Result<(), String> {
    app.get_webview_window("main")
        .ok_or("main window is unavailable")?
        .set_title("Mod X")
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_trainer_package(
    app: tauri::AppHandle,
    url: String,
    expected_sha256: Option<String>,
) -> Result<String, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "The trainer download URL is invalid.".to_string())?;
    if !valid_trainer_package_url(&parsed) {
        return Err("Trainer packages must come from a verified GitHub Release asset.".into());
    }
    let segments = parsed.path_segments().map(|parts| parts.collect::<Vec<_>>()).unwrap_or_default();
    let expected = expected_sha256.map(|value| value.to_ascii_lowercase());
    if expected.as_ref().is_some_and(|value| value.len() != 64 || !value.chars().all(|item| item.is_ascii_hexdigit())) {
        return Err("The catalogue supplied an invalid trainer checksum.".into());
    }
    let file_name = segments.last().unwrap().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let mut response = trainer_store_client()?.get(parsed).send()
            .map_err(|error| format!("The trainer could not be downloaded: {error}"))?
            .error_for_status()
            .map_err(|error| format!("The trainer download was rejected: {error}"))?;
        const MAX_PACKAGE_SIZE: u64 = 32 * 1024 * 1024;
        if response.content_length().is_some_and(|size| size == 0 || size > MAX_PACKAGE_SIZE) {
            return Err("The trainer package is empty or exceeds the 32 MB limit.".into());
        }
        let folder = app.path().local_data_dir().map_err(|error| error.to_string())?
            .join("ModX").join("trainers");
        std::fs::create_dir_all(&folder).map_err(|error| format!("Could not create the trainer folder: {error}"))?;
        let target = folder.join(&file_name);
        let temporary = folder.join(format!("{file_name}.download"));
        let mut output = std::fs::File::create(&temporary).map_err(|error| format!("Could not create the trainer download: {error}"))?;
        let mut hasher = Sha256::new();
        let mut total = 0u64;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = response.read(&mut buffer).map_err(|error| format!("The trainer download was interrupted: {error}"))?;
            if read == 0 { break; }
            total += read as u64;
            if total > MAX_PACKAGE_SIZE { let _ = std::fs::remove_file(&temporary); return Err("The trainer package exceeds the 32 MB limit.".into()); }
            hasher.update(&buffer[..read]);
            output.write_all(&buffer[..read]).map_err(|error| format!("Could not save the trainer: {error}"))?;
        }
        output.flush().map_err(|error| format!("Could not finish saving the trainer: {error}"))?;
        if total == 0 { let _ = std::fs::remove_file(&temporary); return Err("The trainer package is empty.".into()); }
        let actual = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        if expected.as_ref().is_some_and(|value| value != &actual) {
            let _ = std::fs::remove_file(&temporary);
            return Err("The trainer package failed its integrity check.".into());
        }
        if target.exists() { std::fs::remove_file(&target).map_err(|error| format!("Could not replace the old trainer: {error}"))?; }
        std::fs::rename(&temporary, &target).map_err(|error| format!("Could not activate the trainer: {error}"))?;
        Ok(target.to_string_lossy().into_owned())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn download_community_cheat_table(
    app: tauri::AppHandle,
    game_id: String,
    table_id: String,
    filename: String,
    expected_sha256: String,
) -> Result<String, String> {
    if game_id.is_empty() || game_id.len() > 200 || game_id.chars().any(char::is_control) {
        return Err("The game identity for this table is invalid.".into());
    }
    if table_id.len() < 8 || table_id.len() > 80
        || !table_id.chars().all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("The community table identity is invalid.".into());
    }
    if filename.len() > 180 || !filename.to_ascii_lowercase().ends_with(".ct")
        || filename.contains(['/', '\\', ':'])
        || filename.chars().any(char::is_control)
        || filename == ".ct"
    {
        return Err("The community table filename is invalid.".into());
    }
    let expected_sha256 = expected_sha256.to_ascii_lowercase();
    if expected_sha256.len() != 64 || !expected_sha256.chars().all(|character| character.is_ascii_hexdigit()) {
        return Err("The community table checksum is invalid.".into());
    }
    let url = reqwest::Url::parse(&format!(
        "https://modx.vortex-prime-emu.com/tables/{table_id}/download"
    )).map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut response = trainer_store_client()?.get(url).send()
            .map_err(|error| format!("The community table could not be downloaded: {error}"))?
            .error_for_status()
            .map_err(|error| format!("The community table download was rejected: {error}"))?;
        const MAX_TABLE_SIZE: u64 = 64 * 1024 * 1024;
        if response.content_length().is_some_and(|size| size == 0 || size > MAX_TABLE_SIZE) {
            return Err("The community table is empty or exceeds the 64 MB limit.".into());
        }
        let safe_game_id = game_id.chars().map(|character| {
            if character.is_ascii_alphanumeric() || character == '-' { character } else { '_' }
        }).collect::<String>();
        let folder = app.path().local_data_dir().map_err(|error| error.to_string())?
            .join("ModX").join("Cheats").join(safe_game_id);
        std::fs::create_dir_all(&folder).map_err(|error| format!("Could not create the cheat table folder: {error}"))?;
        let target = folder.join(&filename);
        let temporary = folder.join(format!("{filename}.download"));
        let mut output = std::fs::File::create(&temporary).map_err(|error| format!("Could not create the cheat table download: {error}"))?;
        let mut hasher = Sha256::new();
        let mut total = 0u64;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = response.read(&mut buffer).map_err(|error| format!("The cheat table download was interrupted: {error}"))?;
            if read == 0 { break; }
            total += read as u64;
            if total > MAX_TABLE_SIZE {
                let _ = std::fs::remove_file(&temporary);
                return Err("The community table exceeds the 64 MB limit.".into());
            }
            hasher.update(&buffer[..read]);
            output.write_all(&buffer[..read]).map_err(|error| format!("Could not save the cheat table: {error}"))?;
        }
        output.flush().map_err(|error| format!("Could not finish saving the cheat table: {error}"))?;
        if total == 0 {
            let _ = std::fs::remove_file(&temporary);
            return Err("The community table is empty.".into());
        }
        let actual = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        if expected_sha256 != actual {
            let _ = std::fs::remove_file(&temporary);
            return Err("The community table failed its integrity check.".into());
        }
        if target.exists() { std::fs::remove_file(&target).map_err(|error| format!("Could not replace the old cheat table: {error}"))?; }
        std::fs::rename(&temporary, &target).map_err(|error| format!("Could not activate the cheat table: {error}"))?;
        Ok(target.to_string_lossy().into_owned())
    }).await.map_err(|error| error.to_string())?
}

fn valid_trainer_package_url(url: &reqwest::Url) -> bool {
    let segments = url.path_segments().map(|parts| parts.collect::<Vec<_>>()).unwrap_or_default();
    url.scheme() == "https" && url.host_str() == Some("github.com")
        && segments.len() >= 6 && segments[2] == "releases" && segments[3] == "download"
        && !segments[0].is_empty() && !segments[1].is_empty()
        && segments.last().is_some_and(|name| name.to_ascii_lowercase().ends_with(".modxtrainer"))
}

fn trainer_store_client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("ModX-Desktop/0.1")
        .build()
        .map_err(|error| format!("Could not prepare the trainer catalogue request: {error}"))
}

fn trainer_store_json(url: reqwest::Url) -> Result<serde_json::Value, String> {
    let response = trainer_store_client()?.get(url).header(reqwest::header::ACCEPT, "application/json").send()
        .map_err(|error| format!("The trainer catalogue could not be reached: {error}"))?;
    let status = response.status();
    let payload = response.json::<serde_json::Value>()
        .map_err(|error| format!("The trainer catalogue returned an invalid response: {error}"))?;
    if !status.is_success() {
        return Err(payload.get("error").or_else(|| payload.get("message")).and_then(|value| value.as_str())
            .unwrap_or("The trainer catalogue request failed.").to_string());
    }
    Ok(payload)
}

#[tauri::command]
async fn search_trainer_store_games(query: String) -> Result<serde_json::Value, String> {
    let query = query.trim().to_owned();
    if query.len() < 2 || query.len() > 120 || query.chars().any(char::is_control) {
        return Err("Enter at least two valid characters to search for a game.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut url = reqwest::Url::parse("https://modx.vortex-prime-emu.com/games")
            .map_err(|error| error.to_string())?;
        url.query_pairs_mut().append_pair("q", &query);
        trainer_store_json(url)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn find_community_cheat_tables(executable: String) -> Result<serde_json::Value, String> {
    let executable = executable.trim().to_owned();
    if executable.len() < 5 || executable.len() > 260 || !executable.to_ascii_lowercase().ends_with(".exe")
        || executable.contains(['\\', '/']) || executable.chars().any(char::is_control) {
        return Err("Select a valid detected game executable.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut url = reqwest::Url::parse("https://modx.vortex-prime-emu.com/tables")
            .map_err(|error| error.to_string())?;
        url.query_pairs_mut().append_pair("executable", &executable).append_pair("platform", "windows");
        trainer_store_json(url)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn find_emulator_cheats(game_id: String) -> Result<serde_json::Value, String> {
    if game_id.is_empty() || game_id.len() > 80
        || !game_id.chars().all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || matches!(character, '-' | '_' | '.')) {
        return Err("Select a valid emulator game ID.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let url = reqwest::Url::parse(&format!("https://modx.vortex-prime-emu.com/emulators/{game_id}"))
            .map_err(|error| error.to_string())?;
        trainer_store_json(url)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn download_emulator_cheat(
    app: tauri::AppHandle,
    game_id: String,
    cheat_id: String,
    filename: String,
    expected_sha256: String,
) -> Result<String, String> {
    if game_id.is_empty() || game_id.len() > 80
        || !game_id.chars().all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || matches!(character, '-' | '_' | '.')) {
        return Err("The emulator game ID is invalid.".into());
    }
    if cheat_id.len() != 36 || !cheat_id.chars().all(|character| character.is_ascii_hexdigit() || character == '-') {
        return Err("The emulator cheat identity is invalid.".into());
    }
    if filename.len() > 180 || !filename.to_ascii_lowercase().ends_with(".json")
        || filename.contains(['/', '\\', ':']) || filename.chars().any(char::is_control) {
        return Err("The emulator cheat filename is invalid.".into());
    }
    let expected_sha256 = expected_sha256.to_ascii_lowercase();
    if expected_sha256.len() != 64 || !expected_sha256.chars().all(|character| character.is_ascii_hexdigit()) {
        return Err("The emulator cheat checksum is invalid.".into());
    }
    let url = reqwest::Url::parse(&format!("https://modx.vortex-prime-emu.com/emulators/{cheat_id}/download"))
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut response = trainer_store_client()?.get(url).send()
            .map_err(|error| format!("The emulator cheat could not be downloaded: {error}"))?
            .error_for_status()
            .map_err(|error| format!("The emulator cheat download was rejected: {error}"))?;
        const MAX_CHEAT_SIZE: u64 = 2 * 1024 * 1024;
        if response.content_length().is_some_and(|size| size == 0 || size > MAX_CHEAT_SIZE) {
            return Err("The emulator cheat file is empty or exceeds the 2 MB limit.".into());
        }
        let folder = app.path().local_data_dir().map_err(|error| error.to_string())?
            .join("ModX").join("Cheats").join("Emulators").join(&game_id);
        std::fs::create_dir_all(&folder).map_err(|error| format!("Could not create the emulator cheat folder: {error}"))?;
        let target = folder.join(&filename);
        let temporary = folder.join(format!("{filename}.download"));
        let mut output = std::fs::File::create(&temporary).map_err(|error| format!("Could not create the emulator cheat download: {error}"))?;
        let mut hasher = Sha256::new();
        let mut total = 0u64;
        let mut buffer = [0u8; 32 * 1024];
        loop {
            let read = response.read(&mut buffer).map_err(|error| format!("The emulator cheat download was interrupted: {error}"))?;
            if read == 0 { break; }
            total += read as u64;
            if total > MAX_CHEAT_SIZE {
                let _ = std::fs::remove_file(&temporary);
                return Err("The emulator cheat file exceeds the 2 MB limit.".into());
            }
            hasher.update(&buffer[..read]);
            output.write_all(&buffer[..read]).map_err(|error| format!("Could not save the emulator cheat: {error}"))?;
        }
        output.flush().map_err(|error| format!("Could not finish saving the emulator cheat: {error}"))?;
        let actual = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        if total == 0 || expected_sha256 != actual {
            let _ = std::fs::remove_file(&temporary);
            return Err("The downloaded emulator cheat failed its integrity check.".into());
        }
        if target.exists() { std::fs::remove_file(&target).map_err(|error| format!("Could not replace the old JSON file: {error}"))?; }
        std::fs::rename(&temporary, &target).map_err(|error| format!("Could not save the emulator cheat file: {error}"))?;
        Ok(target.to_string_lossy().into_owned())
    }).await.map_err(|error| error.to_string())?
}

fn user_database(app: &tauri::AppHandle) -> Result<rusqlite::Connection, String> {
    let path = app
        .path()
        .local_data_dir()
        .map_err(|error| error.to_string())?
        .join("ModX")
        .join("modx.db");
    detection::database::open(&path)
}

fn valid_logical_game_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 200
        && value.chars().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
        })
}

#[tauri::command]
fn get_hidden_games(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    detection::database::hidden_game_ids(&user_database(&app)?)
}

#[tauri::command]
fn get_theme_preference(app: tauri::AppHandle) -> Result<String, String> {
    Ok(
        detection::database::setting(&user_database(&app)?, "theme")?
            .filter(|value| matches!(value.as_str(), "system" | "light" | "dark"))
            .unwrap_or_else(|| "system".into()),
    )
}

#[tauri::command]
fn set_theme_preference(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    if !matches!(theme.as_str(), "system" | "light" | "dark") {
        return Err("Choose System, Light, or Dark.".into());
    }
    detection::database::set_setting(&user_database(&app)?, "theme", &theme)
}

fn valid_locale_preference(locale: &str) -> bool {
    locale == "system"
        || (locale.len() >= 2
            && locale.len() <= 35
            && locale
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || character == '-'))
}

#[tauri::command]
fn get_locale_preference(app: tauri::AppHandle) -> Result<String, String> {
    let database = user_database(&app)?;
    let explicitly_chosen = detection::database::setting(&database, "locale_explicit")?
        .is_some_and(|value| value == "1");
    if !explicitly_chosen {
        return Ok("en-AU".into());
    }
    Ok(detection::database::setting(&database, "locale")?
        .filter(|value| valid_locale_preference(value))
        .unwrap_or_else(|| "en-AU".into()))
}

#[tauri::command]
fn set_locale_preference(app: tauri::AppHandle, locale: String) -> Result<(), String> {
    if !valid_locale_preference(&locale) {
        return Err("Choose a valid language and region.".into());
    }
    let database = user_database(&app)?;
    detection::database::set_setting(&database, "locale", &locale)?;
    detection::database::set_setting(&database, "locale_explicit", "1")
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn collect_windows_locale(
    locale_name: windows_sys::core::PCWSTR,
    _flags: u32,
    locales: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::core::BOOL {
    if locale_name.is_null() || locales == 0 {
        return 1;
    }
    let mut length = 0;
    // SAFETY: Windows provides a valid null-terminated locale name for the duration of this call.
    while unsafe { *locale_name.add(length) } != 0 {
        length += 1;
    }
    // SAFETY: The callback receives the Vec pointer supplied to EnumSystemLocalesEx below.
    let values = unsafe { &mut *(locales as *mut Vec<String>) };
    // SAFETY: `length` was determined by scanning the callback's valid UTF-16 buffer.
    let value =
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(locale_name, length) });
    if valid_locale_preference(&value) {
        values.push(value);
    }
    1
}

#[tauri::command]
fn get_available_locales() -> Result<Vec<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let mut locales = Vec::new();
        // SAFETY: The callback only mutates `locales` synchronously during this API call.
        let succeeded = unsafe {
            windows_sys::Win32::Globalization::EnumSystemLocalesEx(
                Some(collect_windows_locale),
                windows_sys::Win32::Globalization::LOCALE_ALL,
                (&mut locales as *mut Vec<String>) as isize,
                std::ptr::null(),
            )
        };
        if succeeded == 0 {
            return Err("Windows could not enumerate its supported locales.".into());
        }
        locales.sort_unstable();
        locales.dedup();
        Ok(locales)
    }
    #[cfg(not(target_os = "windows"))]
    Ok(vec!["en-AU".into(), "en-GB".into(), "en-US".into()])
}

#[derive(serde::Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    draft: bool,
    prerelease: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseDiscovery {
    latest_version: Option<String>,
    release_url: Option<String>,
    update_available: bool,
    no_public_release: bool,
    development_build: bool,
}

fn normalized_release_version(tag: &str) -> Result<semver::Version, String> {
    semver::Version::parse(tag.trim().strip_prefix('v').unwrap_or(tag.trim()))
        .map_err(|_| "The latest release has an invalid semantic version.".to_string())
}

fn classify_release(
    current: &semver::Version,
    release: GitHubRelease,
) -> Result<ReleaseDiscovery, String> {
    if release.draft || release.prerelease {
        return Ok(ReleaseDiscovery {
            latest_version: None,
            release_url: None,
            update_available: false,
            no_public_release: true,
            development_build: cfg!(debug_assertions),
        });
    }
    let latest = normalized_release_version(&release.tag_name)?;
    Ok(ReleaseDiscovery {
        latest_version: Some(latest.to_string()),
        release_url: Some(release.html_url),
        update_available: latest > *current,
        no_public_release: false,
        development_build: cfg!(debug_assertions),
    })
}

fn discover_release(current: &semver::Version) -> Result<ReleaseDiscovery, String> {
    let response = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("ModX-Desktop-Updater")
        .build()
        .map_err(|error| error.to_string())?
        .get("https://api.github.com/repos/rileyadams05/ModX/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .map_err(|error| format!("Could not contact the update service: {error}"))?;

    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(ReleaseDiscovery {
            latest_version: None,
            release_url: None,
            update_available: false,
            no_public_release: true,
            development_build: cfg!(debug_assertions),
        });
    }
    let response = response
        .error_for_status()
        .map_err(|error| format!("The update service returned an error: {error}"))?;
    let release: GitHubRelease = response
        .json()
        .map_err(|_| "The update service returned malformed release metadata.".to_string())?;
    classify_release(current, release)
}

#[tauri::command]
async fn discover_latest_release(app: tauri::AppHandle) -> Result<ReleaseDiscovery, String> {
    let current = app.package_info().version.clone();
    tauri::async_runtime::spawn_blocking(move || discover_release(&current))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_latest_release() -> Result<(), String> {
    open_external_url("https://github.com/rileyadams05/ModX/releases/latest")
}

#[tauri::command]
fn hide_games(app: tauri::AppHandle, game_ids: Vec<String>) -> Result<Vec<String>, String> {
    if game_ids.is_empty()
        || game_ids.len() > 500
        || game_ids
            .iter()
            .any(|game_id| !valid_logical_game_id(game_id))
    {
        return Err("Choose one or more valid games to hide.".into());
    }
    detection::database::hide_games(&mut user_database(&app)?, &game_ids)
}

#[tauri::command]
fn restore_hidden_game(app: tauri::AppHandle, game_id: String) -> Result<Vec<String>, String> {
    if !valid_logical_game_id(&game_id) {
        return Err("The hidden game identity is invalid.".into());
    }
    detection::database::restore_hidden_game(&user_database(&app)?, &game_id)
}

#[tauri::command]
fn restore_all_hidden_games(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    detection::database::restore_all_hidden_games(&mut user_database(&app)?)
}

#[tauri::command]
async fn scan_installed_library(
    app: tauri::AppHandle,
) -> Result<detection::LibrarySnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || detection::scan(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogueRefresh {
    updated: bool,
    snapshot: detection::LibrarySnapshot,
}

#[tauri::command]
async fn refresh_catalogue_and_library(app: tauri::AppHandle) -> Result<CatalogueRefresh, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let updated = match catalogue::refresh_remote(&app) {
            Ok(updated) => updated,
            Err(error) => {
                eprintln!("[Catalogue] Refresh rejected: {error}");
                false
            }
        };
        Ok(CatalogueRefresh {
            updated,
            snapshot: detection::refresh_artwork(&app)?,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn add_manual_installed_game(
    app: tauri::AppHandle,
    executable_path: String,
) -> Result<detection::LibrarySnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || detection::add_manual_game(&app, executable_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_recent_games(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    detection::database::recent_games(&user_database(&app)?)
}

#[tauri::command]
fn launch_detected_installation(
    app: tauri::AppHandle,
    installation_id: String,
) -> Result<Vec<String>, String> {
    detection::launch_installation(&app, installation_id.clone())?;
    let db = user_database(&app)?;
    overlay::launched(&db, &installation_id)?;
    detection::database::record_launch(&db, &installation_id)
        .and_then(|_| detection::database::recent_games(&db))
        .map_err(|e| format!("Game launched, but Quick Launch could not update. {e}"))
}

#[tauri::command]
async fn refresh_game_artwork(app: tauri::AppHandle) -> Result<detection::LibrarySnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || detection::refresh_artwork(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_library_cover(app: tauri::AppHandle, game_id: String, image_path: String) -> Result<detection::LibrarySnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || detection::set_user_cover(&app, game_id, image_path))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn read_artwork_asset(app: tauri::AppHandle, path: String) -> Result<String, String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use std::{fs, path::PathBuf};
    use tauri::Manager;

    let local_data = app
        .path()
        .local_data_dir()
        .map_err(|error| error.to_string())?;
    let root = local_data
        .join("ModX")
        .join("Cache")
        .join("Artwork")
        .canonicalize()
        .map_err(|error| format!("Artwork cache is unavailable: {error}"))?;
    let candidate = PathBuf::from(path)
        .canonicalize()
        .map_err(|error| format!("Artwork file is unavailable: {error}"))?;
    let normalized = candidate
        .to_string_lossy()
        .replace('/', "\\")
        .to_lowercase();
    let packages_root = local_data
        .join("Packages")
        .canonicalize()
        .unwrap_or_else(|_| local_data.join("Packages"));
    let virtualized_cache = candidate.starts_with(packages_root)
        && normalized.contains("\\localcache\\local\\modx\\cache\\artwork\\");
    if !candidate.starts_with(&root) && !virtualized_cache {
        return Err("Artwork path is outside the Mod X cache".into());
    }
    let bytes = fs::read(&candidate).map_err(|error| error.to_string())?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err("Artwork file is unexpectedly large".into());
    }
    let format = image::guess_format(&bytes)
        .map_err(|error| format!("Artwork format is invalid: {error}"))?;
    let decoded = image::load_from_memory_with_format(&bytes, format)
        .map_err(|error| format!("Artwork file is corrupt: {error}"))?;
    if decoded.width() < 32 || decoded.height() < 32 {
        return Err("Artwork dimensions are invalid".into());
    }
    let mime = match format {
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::WebP => "image/webp",
        _ => return Err("Artwork format is not supported by the library UI".into()),
    };
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(community::packages::Drops::default())
        .on_window_event(|window, event| {
            use tauri::Emitter;
            if window.label() != "main" { return; }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Err(e) = watchdogs::shutdown() {
                    api.prevent_close();
                    eprintln!("Watch Dogs cleanup failed. {e}");
                } else {
                    overlay::stop();
                    if let Some(panel) = window.get_webview_window("trainer-overlay") {
                        let _ = panel.destroy();
                    }
                }
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let archives = window.state::<community::packages::Drops>().record(paths);
                if !archives.is_empty() {
                    let _ = window.emit("library-archives", archives);
                }
            }
        })
        .setup(|app| {

            if let Some(window) = app.get_webview_window("main") {
                window.show()?;
                window.set_focus()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            watchdogs::watch_dogs_control,
            overlay::overlay_config,
            overlay::overlay_close,
            overlay::overlay_target,
            overlay::overlay_shortcut_get,
            overlay::overlay_shortcut_set,
            frontend_ready,
            download_community_cheat_table,
            find_community_cheat_tables,
            find_emulator_cheats,
            download_emulator_cheat,
            get_hidden_games,
            get_theme_preference,
            set_theme_preference,
            get_locale_preference,
            set_locale_preference,
            get_available_locales,
            discover_latest_release,
            open_latest_release,
            hide_games,
            restore_hidden_game,
            restore_all_hidden_games,
            scan_installed_library,
            refresh_catalogue_and_library,
            add_manual_installed_game,
            get_recent_games,
            launch_detected_installation,
            refresh_game_artwork,
            set_library_cover,
            read_artwork_asset,
            community::packages::library_active,
            community::packages::import_release,
            community::packages::installed_packages,
            community::packages::manage_package,
            community::open_community_source,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mod X");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_stable_logical_game_ids() {
        assert!(valid_logical_game_id("example-game-2"));
        assert!(!valid_logical_game_id("Example Game"));
        assert!(!valid_logical_game_id("../example"));
    }

    #[test]
    fn normalizes_release_tags_and_compares_semantically() {
        assert_eq!(
            normalized_release_version("v0.1.10").unwrap(),
            semver::Version::new(0, 1, 10)
        );
        assert!(
            normalized_release_version("1.10.0").unwrap()
                > normalized_release_version("1.9.0").unwrap()
        );
        assert!(normalized_release_version("not-a-version").is_err());
    }

    #[test]
    fn validates_bcp47_style_locale_preferences() {
        assert!(valid_locale_preference("system"));
        assert!(valid_locale_preference("en-AU"));
        assert!(valid_locale_preference("zh-Hant-HK"));
        assert!(!valid_locale_preference("../en-AU"));
        assert!(!valid_locale_preference("English (Australia)"));
    }

    #[test]
    fn stable_release_discovery_ignores_prereleases() {
        let current = semver::Version::new(1, 0, 0);
        let prerelease = GitHubRelease {
            tag_name: "v2.0.0-beta.1".into(),
            html_url: "https://example.invalid/release".into(),
            draft: false,
            prerelease: true,
        };
        assert!(
            classify_release(&current, prerelease)
                .unwrap()
                .no_public_release
        );
    }

    #[test]
    fn stable_release_discovery_finds_newer_semver() {
        let current = semver::Version::new(0, 1, 9);
        let release = GitHubRelease {
            tag_name: "v0.1.10".into(),
            html_url: "https://example.invalid/release".into(),
            draft: false,
            prerelease: false,
        };
        let discovery = classify_release(&current, release).unwrap();
        assert_eq!(discovery.latest_version.as_deref(), Some("0.1.10"));
        assert!(discovery.update_available);
    }

    #[test]
    fn trainer_packages_are_limited_to_github_release_assets() {
        assert!(valid_trainer_package_url(&reqwest::Url::parse("https://github.com/user/table/releases/download/v1.0.0/table.modxtrainer").unwrap()));
        assert!(!valid_trainer_package_url(&reqwest::Url::parse("https://github.com/user/table/releases/download/v1.0.0/Table.ct").unwrap()));
        assert!(!valid_trainer_package_url(&reqwest::Url::parse("https://github.com/user/table/releases/tag/v1.0.0").unwrap()));
        assert!(!valid_trainer_package_url(&reqwest::Url::parse("https://github.example/user/table/releases/download/v1.0.0/table.modxtrainer").unwrap()));
    }
}
