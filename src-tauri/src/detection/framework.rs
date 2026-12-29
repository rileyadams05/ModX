use std::path::Path;

pub fn detect(install: &Path) -> Vec<String> {
    let mut found = Vec::new();
    if install.join("BepInEx").is_dir() || install.join("doorstop_config.ini").is_file() {
        found.push("BepInEx".into());
    }
    if install.join("MelonLoader").is_dir() || install.join("MelonLoader.dll").is_file() {
        found.push("MelonLoader".into());
    }
    found
}
