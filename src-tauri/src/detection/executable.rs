use std::path::{Path, PathBuf};

const SKIP_NAMES: &[&str] = &[
    "unins",
    "uninstall",
    "setup",
    "install",
    "update",
    "crash",
    "report",
    "redist",
    "vcredist",
    "dxsetup",
    "easyanticheat",
    "battleye",
    "webhelper",
    "cefprocess",
    "helper",
    "bootstrap",
    "prereq",
    "unitycrashhandler",
    "launcher_old",
];
const SKIP_DIRS: &[&str] = &[
    "_commonredist",
    "redist",
    "prerequisites",
    "support",
    "installer",
    "tools",
    "sdk",
];

pub fn find_best(root: &Path, title: &str) -> Option<PathBuf> {
    ranked(root, title, false).into_iter().next()
}

pub fn icon_candidates(root: &Path, title: &str) -> Vec<PathBuf> {
    ranked(root, title, true)
}

fn ranked(root: &Path, title: &str, include_small: bool) -> Vec<PathBuf> {
    if !root.is_dir() {
        return Vec::new();
    }
    let title_key: String = title
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let mut choices = Vec::new();
    for entry in walkdir::WalkDir::new(root)
        .max_depth(6)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0
                || !entry.file_type().is_dir()
                || !SKIP_DIRS.contains(&entry.file_name().to_string_lossy().to_lowercase().as_str())
        })
        .flatten()
        .take(10_000)
    {
        if !entry.file_type().is_file()
            || !entry
                .path()
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
        {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if SKIP_NAMES.iter().any(|word| name.contains(word)) {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let stem: String = entry
            .path()
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        // Some games ship a tiny title executable backed by a large DLL.
        if size == 0 || (!include_small && size < 300_000 && stem != title_key) {
            continue;
        }
        let mut score = (size.min(500_000_000) / 1_000_000) as i64;
        if !title_key.is_empty() && (stem.contains(&title_key) || title_key.contains(&stem)) {
            score += 500;
        }
        if name.contains("shipping") {
            score += 350;
        }
        if entry.depth() <= 2 {
            score += 120;
        }
        if name.contains("launcher") {
            score -= 180;
        }
        choices.push((score, entry.path().to_path_buf()));
    }
    choices.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    choices.into_iter().map(|(_, path)| path).collect()
}

pub fn version(path: Option<&Path>) -> Option<String> {
    #[cfg(target_os = "windows")]
    if let Some(path) = path {
        use std::os::windows::process::CommandExt;
        let escaped = path.to_string_lossy().replace('\'', "''");
        let script = format!(
            "(Get-Item -LiteralPath '{}').VersionInfo.FileVersion",
            escaped
        );
        if let Ok(output) = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(0x08000000)
            .output()
        {
            let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}
