pub mod battlenet;
pub mod epic;
pub mod gog;
pub mod registry_launchers;
pub mod steam;
pub mod ubisoft;
pub mod xbox;

use super::model::{DetectedGame, GameSource};
use super::{executable, framework, identity};
use std::path::{Path, PathBuf};

pub(crate) fn game(
    source: GameSource,
    source_id: Option<String>,
    title: String,
    install: PathBuf,
    preferred_exe: Option<PathBuf>,
    launch_uri: Option<String>,
) -> DetectedGame {
    let exe = preferred_exe
        .filter(|p| p.is_file())
        .or_else(|| executable::find_best(&install, &title));
    let executable_version = executable::version(exe.as_deref());
    let source_key = source.as_str();
    let stable = source_id.clone().unwrap_or_else(|| identity::slug(&title));
    DetectedGame {
        id: format!("{source_key}:{stable}"),
        title,
        source,
        source_game_id: source_id,
        source_namespace: None,
        install_directory: install.to_string_lossy().to_string(),
        executable_path: exe.as_ref().map(|p| p.to_string_lossy().to_string()),
        launch_uri,
        game_version: executable_version.clone(),
        executable_version,
        cover_path: None,
        hero_path: None,
        icon_path: None,
        installed: install.exists(),
        last_detected: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64,
        mod_frameworks: framework::detect(Path::new(&install)),
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn powershell(script: &str) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let output = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn powershell(_: &str) -> Result<String, String> {
    Ok(String::new())
}
