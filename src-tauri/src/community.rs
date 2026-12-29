pub(crate) mod archive;
pub mod layout;
pub use layout::Layout;
#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct OverlayAppearance {
    title: String,
    accent: String,
    background: String,
    text: String,
    row_height: u8,
    #[serde(default)]
    width: Option<u16>,
    #[serde(default)]
    height: Option<u16>,
    #[serde(default)]
    anchor: Option<String>,
    #[serde(default)]
    margin: Option<u8>,
}
impl OverlayAppearance {
    pub(crate) fn geometry(&self) -> (i32, i32, String, i32) {
        (i32::from(self.width.unwrap_or(372)), i32::from(self.height.unwrap_or(490)), self.anchor.clone().unwrap_or_else(|| "top-left".into()), i32::from(self.margin.unwrap_or(20)))
    }
    pub(crate) fn validate(&self) -> Result<(), String> {
        let hex = |s: &str| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit());
        if self.title.trim().is_empty() || self.title.len() > 60 || self.title.chars().any(char::is_control) {
            return Err("overlay.title needs 1–60 plain characters".into());
        }
        for (name, value) in [("accent", &self.accent), ("background", &self.background), ("text", &self.text)] {
            if !hex(value) { return Err(format!("overlay.{name} needs a six-digit hex color")); }
        }
        if !(28..=70).contains(&self.row_height) { return Err("overlay.row_height needs 28–70 pixels".into()); }
        if self.width.is_some_and(|v| !(260..=720).contains(&v)) { return Err("overlay.width needs 260–720 pixels".into()); }
        if self.height.is_some_and(|v| !(280..=900).contains(&v)) { return Err("overlay.height needs 280–900 pixels".into()); }
        if self.anchor.as_deref().is_some_and(|v| !matches!(v, "top-left" | "top-right" | "bottom-left" | "bottom-right")) { return Err("overlay.anchor needs a screen corner".into()); }
        if self.margin.is_some_and(|v| v > 100) { return Err("overlay.margin needs 0–100 pixels".into()); }
        Ok(())
    }
}
pub mod packages;
pub mod tools;
use crate::user_database;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

pub(crate) fn repo_path(url: &str) -> Option<&str> {
    let path = url
        .trim()
        .strip_prefix("https://github.com/")?
        .trim_end_matches('/');
    let (owner, name) = path.split_once('/')?;
    let valid = |s: &str| {
        !s.is_empty()
            && s.len() <= 100
            && s != "."
            && s != ".."
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    (valid(owner) && valid(name)).then_some(path)
}
#[tauri::command]
pub fn open_community_source(url: String) -> Result<(), String> {
    let path = repo_path(&url).ok_or("Invalid GitHub repository")?;
    crate::open_external_url(&format!("https://github.com/{path}"))
}

#[derive(Deserialize, Serialize, Clone)]
struct Owner {
    login: String,
}
#[derive(Deserialize, Serialize, Clone)]
struct Repo {
    #[serde(default)]
    private: bool,
    #[serde(default)]
    topics: Vec<String>,
    owner: Owner,
    name: String,
    default_branch: String,
    html_url: String,
    stargazers_count: u64,
    updated_at: String,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub(crate) struct PackageFile {
    path: String,
    role: FileRole,
    sha256: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
enum FileRole {
    Cheat,
    Mod,
    Support,
}

// Studio and archive import accept identical relative paths and file declarations.
pub(crate) fn package_files(
    cheat: (&str, Option<&str>),
    modification: (&str, Option<&str>),
    files: &[PackageFile],
) -> Result<std::collections::BTreeMap<String, Option<String>>, String> {
    let mut paths = std::collections::BTreeMap::new();
    let mut seen = std::collections::HashSet::new();
    let mut primary = false;
    let mut add = |key: &str, path: &str, digest: Option<&str>| -> Result<(), String> {
        let path = archive::clean(path).map_err(|e| format!("{key} {e}"))?;
        if path
            .rsplit('/')
            .next()
            .is_some_and(|p| p.eq_ignore_ascii_case("modx.json"))
            || !seen.insert(path.to_lowercase())
        {
            return Err(format!("{key} is a duplicate or reserved file path"));
        }
        if digest.is_some_and(|d| d.len() != 64 || !d.bytes().all(|b| b.is_ascii_hexdigit())) {
            return Err(format!("{key} needs a valid SHA-256 digest"));
        }
        paths.insert(path, digest.map(str::to_owned));
        Ok(())
    };
    for (key, (path, sum)) in [("cheat_file", cheat), ("mod_file", modification)] {
        if !path.is_empty() || sum.is_some() {
            add(key, path, sum)?;
            primary = true;
        }
    }
    for (i, f) in files.iter().enumerate() {
        add(&format!("files[{i}]"), &f.path, f.sha256.as_deref())?;
        primary |= f.role != FileRole::Support;
    }
    if paths.len() > 255 {
        return Err("At most 255 files plus modx.json are supported".into());
    }
    if !paths.is_empty() && !primary {
        return Err("Declare a cheat or mod alongside supporting files".into());
    }
    Ok(paths)
}

#[derive(Deserialize, Serialize, Clone)]
struct Manifest {
    #[serde(default)]
    overlay: Option<OverlayAppearance>,
    #[serde(default)]
    files: Vec<PackageFile>,
    #[serde(default)]
    layout: Option<Layout>,
    name: String,
    game: String,
    game_version: String,
    #[serde(default)]
    file_version: Option<String>,
    author: String,
    #[serde(default)]
    cheat_file: String,
    #[serde(default)]
    mod_file: String,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    sha256: Option<String>,
    #[serde(default)]
    mod_sha256: Option<String>,
    description: String,
    #[serde(default, alias = "downloadUrl")]
    download_url: Option<String>,
    #[serde(default)]
    download: Option<String>,
    #[serde(default, alias = "downloadTarget")]
    download_target: Option<String>,
}
fn binary(value: &str) -> bool {
    let decoded = percent_encoding::percent_decode_str(value)
        .decode_utf8_lossy()
        .to_ascii_lowercase();
    decoded.split(['?', '#', '&', '=']).any(|part| {
        matches!(
            part.trim_end_matches([' ', '.', '/'])
                .rsplit_once('.')
                .map(|(_, s)| s),
            Some(
                "exe"
                    | "dll"
                    | "bat"
                    | "cmd"
                    | "ps1"
                    | "vbs"
                    | "msi"
                    | "asi"
                    | "so"
                    | "dylib"
                    | "sh"
                    | "lua"
                    | "py"
                    | "js"
                    | "jar"
                    | "scr"
                    | "com"
                    | "sys"
            )
        )
    })
}
fn parse_manifest(bytes: &[u8]) -> Option<Manifest> {
    let m: Manifest = serde_json::from_slice(bytes).ok()?;
    for field in [&m.name, &m.game, &m.game_version, &m.author, &m.description] {
        if field.trim().is_empty() || field.len() > 4096 {
            return None;
        }
    }
    if m.declared_files().ok()?.is_empty() {
        return None;
    }
    if let Some(layout) = &m.layout {
        layout.validate().ok()?;
    }
    if let Some(overlay) = &m.overlay { overlay.validate().ok()?; }
    Some(m)
}
impl Manifest {
    fn declared_files(&self) -> Result<std::collections::BTreeMap<String, Option<String>>, String> {
        package_files(
            (&self.cheat_file, self.sha256.as_deref()),
            (&self.mod_file, self.mod_sha256.as_deref()),
            &self.files,
        )
    }
    fn warning(&self) -> bool {
        binary(&self.cheat_file)
            || binary(&self.mod_file)
            || self.files.iter().any(|file| binary(&file.path))
            || [&self.download_url, &self.download, &self.download_target]
                .into_iter()
                .flatten()
                .any(|s| binary(s))
    }
}
#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    repo: Repo,
    manifest: Manifest,
    warning: bool,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
mod tests {
    use super::*;
    const VALID: &str = r#"{"name":"Solo","game":"Example","game_version":"1.2","author":"Creator","cheat_file":"solo.ct","description":"Offline only"}"#;
    #[test]
    fn valid_and_invalid_manifests() {
        let valid = parse_manifest(VALID.as_bytes()).unwrap();
        assert_eq!(valid.game, "Example");
        assert!(!valid.warning());
        for invalid in [
            "",
            "not json",
            "{}",
            &VALID.replace("Solo", " "),
            &VALID.replace("cheat_file", "wrong"),
            &VALID.replace("\"1.2\"", "123"),
        ] {
            assert!(parse_manifest(invalid.as_bytes()).is_none());
        }
    }
    #[test]
    fn community_overlay_is_validated_with_the_manifest() {
        let valid = VALID.replace("}", r##", "overlay":{"title":"Creator menu","accent":"#6633cc","background":"#10131c","text":"#ffffff","row_height":40}}"##);
        assert!(parse_manifest(valid.as_bytes()).is_some());
        assert!(parse_manifest(valid.replace("#6633cc", "javascript:alert(1)").as_bytes()).is_none());
        assert!(parse_manifest(valid.replace("\"row_height\":40", "\"row_height\":200").as_bytes()).is_none());
    }
    #[test]
    fn warnings_include_encoded_downloads() {
        for ext in ["exe", "DLL", "BAT", "cmd", "ps1", "vbs", "msi"] {
            assert!(binary(&format!("file.{ext}?id=5#x")));
        }
        assert!(!binary("data.exe.ct"));
        let json = VALID.replace(
            "}",
            r#", "download_url":"https://example.com/tool%2eEXE?file=1"}"#,
        );
        assert!(parse_manifest(json.as_bytes()).unwrap().warning());
    }
    #[test]
    fn repository_links_stay_on_github() {
        assert_eq!(repo_path("https://github.com/foo/bar/"), Some("foo/bar"));
        for url in [
            "https://github.com.evil.com/foo/x",
            "https://github.com/foo/..",
            "https://github.com/a/b?q=bad",
        ] {
            assert!(repo_path(url).is_none())
        }
    }
}
