use super::archive::{self, Archive, BuiltIn, Extractor};
use super::*;
use sha2::{Digest, Sha256};

use std::{path::PathBuf, sync::Mutex};

static STORAGE: Mutex<()> = Mutex::new(());
const LIMIT: u64 = 64 * 1024 * 1024;
const META: &str = "modx-install.json";
fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn io(e: std::io::Error) -> String {
    format!("Community package storage: {e}")
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Package {
    id: String,
    entry: Entry,
    files: Vec<Asset>,
    enabled: bool,
    installed_at: u64,
    #[serde(default)]
    backend: String,
    #[serde(skip_deserializing)]
    matches_watch_dogs: bool,
}
pub(crate) fn enabled_overlay(app: &tauri::AppHandle, game_id: &str) -> Option<OverlayAppearance> {
    installed_packages(app.clone(), game_id.to_owned()).ok()?.into_iter()
        .find_map(|p| if p.enabled && p.entry.manifest.layout.is_some() { p.entry.manifest.overlay } else { None })
}
#[derive(Serialize, Deserialize, Clone)]
struct Asset {
    name: String,
    url: String,
    checksum: Option<String>,
    size: u64,
}
pub(super) fn safe_name(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    !stem.is_empty()
        && name.len() <= 150
        && !name.ends_with([' ', '.'])
        && !name.eq_ignore_ascii_case(META)
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
        && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !(stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
}
fn normalized(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
fn compatible(title: &str, versions: &[String], m: &Manifest) -> bool {
    let version = |s: &str| {
        s.trim()
            .trim_start_matches(['v', 'V'])
            .replace([',', ' '], ".")
            .replace("..", ".")
            .to_lowercase()
    };
    !normalized(title).is_empty()
        && normalized(title) == normalized(&m.game)
        && (matches!(
            m.game_version.trim().to_lowercase().as_str(),
            "*" | "any" | "all"
        ) || versions
            .iter()
            .any(|v| version(v) == version(&m.game_version)))
}
fn matches_file_version(title: &str, installed: Option<&str>, m: &Manifest) -> bool {
    let Some((actual, expected)) = installed.zip(m.file_version.as_deref()) else {
        return false;
    };
    let normalize = |value: &str| value.replace(' ', "").replace(',', ".");
    !normalized(title).is_empty()
        && normalized(title) == normalized(&m.game)
        && expected.bytes().any(|b| b.is_ascii_digit())
        && expected
            .bytes()
            .all(|b| b.is_ascii_digit() || b"., ".contains(&b))
        && normalize(actual) == normalize(expected)
}

fn check_game(app: &tauri::AppHandle, game: Option<&str>, m: &Manifest) -> Result<String, String> {
    let db = user_database(app)?;
    let mut stmt=db.prepare("SELECT g.title,v.game_version,g.id,v.executable_version FROM games g JOIN game_installations i ON i.game_id=g.id LEFT JOIN game_versions v ON i.id=v.installation_id WHERE (?1 IS NULL OR g.id=?1) AND i.installed=1").map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map([game], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut matched = None;
    for row in rows {
        let (title, version, id, executable) = row.map_err(|e| e.to_string())?;
        if compatible(&title, &version.into_iter().collect::<Vec<_>>(), m)
            || matches_file_version(&title, executable.as_deref(), m)
        {
            if matched.as_ref().is_some_and(|prev| prev != &id) {
                return Err("Open the matching game and drop this archive again.".into());
            }
            matched = Some(id);
        }
    }
    if let Some(id) = matched {
        return Ok(id);
    }
    Err(format!(
        "This package targets {} ({}). No matching installed game and version were found.",
        m.game, m.game_version
    ))
}
fn root(app: &tauri::AppHandle, game: &str) -> Result<PathBuf, String> {
    let mut base = app.path().local_data_dir().map_err(|e| e.to_string())?;
    for component in ["ModX", "Community", &hash(game)] {
        base.push(component);
        if base.try_exists().map_err(io)? {
            reject_link(&base)?;
        }
    }
    Ok(base)
}
fn folder(base: &Path, id: &str, enabled: bool) -> PathBuf {
    base.join(if enabled { "Enabled" } else { "Disabled" })
        .join(id)
}
fn read_package(path: &Path, enabled: bool) -> Result<Package, String> {
    let mut package: Package = serde_json::from_slice(&fs::read(path.join(META)).map_err(io)?)
        .map_err(|_| "Invalid install record")?;
    if path.file_name().and_then(|n| n.to_str()) != Some(&package.id)
        || package
            .files
            .iter()
            .any(|f| archive::clean(&f.name).is_err())
    {
        return Err("Invalid install record".into());
    }
    if let Some(layout) = &package.entry.manifest.layout {
        layout.validate()?;
    }
    if let Some(overlay) = &package.entry.manifest.overlay {
        overlay.validate()?;
    }
    package.enabled = enabled;
    package.matches_watch_dogs = cfg!(all(windows, target_arch = "x86_64"))
        && enabled
        && matches_bundled_watch_dogs(path, &package);
    Ok(package)
}
// A package may identify the existing bundled integration. It can never choose
// a library to load, a control identifier or a trusted digest.
fn matches_bundled_watch_dogs(path: &Path, package: &Package) -> bool {
    let m = &package.entry.manifest;
    if m.cheat_file != "WatchDogs.dll" || m.sha256.is_none() {
        return false;
    }
    let bundled = include_bytes!("../../watchdogs/modx.json");
    let Some(approved) = parse_manifest(bundled) else {
        return false;
    };
    if m.sha256 != approved.sha256
        || m.game != approved.game
        || m.name != approved.name
        || m.author != approved.author
        || m.game_version != approved.game_version
        || validate_tree(path, package).is_err()
    {
        return false;
    }
    let Some(prefix) = package.files.iter().find_map(|file| {
        file.name
            .strip_suffix("modx.json")
            .filter(|p| p.is_empty() || p.ends_with('/'))
    }) else {
        return false;
    };
    let read = |name: &str, limit: u64| {
        let relative = format!("{prefix}{name}");
        let asset = package
            .files
            .iter()
            .find(|a| a.name == relative && a.size <= limit)?;
        let mut data = Vec::new();
        fs::File::open(path.join(relative))
            .ok()?
            .take(limit + 1)
            .read_to_end(&mut data)
            .ok()?;
        (data.len() as u64 == asset.size).then_some(data)
    };
    let Some(bytes) = read("modx.json", 65536) else {
        return false;
    };
    let Ok(document) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return false;
    };
    if serde_json::from_slice::<serde_json::Value>(bundled)
        .ok()
        .as_ref()
        != Some(&document)
    {
        return false;
    }
    read("WatchDogs.dll", LIMIT).is_some_and(|dll| Some(hash(dll)) == approved.sha256)
}

fn list(base: &Path) -> Result<Vec<Package>, String> {
    let mut items = Vec::new();
    for enabled in [true, false] {
        let dir = folder(base, "", enabled);
        if !dir.exists() {
            continue;
        }
        reject_link(&dir)?;
        for entry in fs::read_dir(dir).map_err(io)?.flatten() {
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                if let Ok(p) = read_package(&entry.path(), enabled) {
                    items.push(p)
                }
            }
        }
    }
    items.sort_by_key(|p| std::cmp::Reverse(p.installed_at));
    Ok(items)
}
#[tauri::command]
pub fn installed_packages(app: tauri::AppHandle, game_id: String) -> Result<Vec<Package>, String> {
    list(&root(&app, &game_id)?)
}

fn save(
    base: &Path,
    mut package: Package,
    mut load: impl FnMut(&Asset) -> Result<Vec<u8>, String>,
) -> Result<(), String> {
    let dest = folder(base, &package.id, false);
    if dest.exists() || folder(base, &package.id, true).exists() {
        return Err("Already installed for this game.".into());
    }
    fs::create_dir_all(dest.parent().unwrap()).map_err(io)?;
    reject_link(base)?;
    reject_link(dest.parent().unwrap())?;
    let staging = base.join(format!(
        ".pending-{}-{}",
        package.id,
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    fs::create_dir(&staging).map_err(io)?;
    let result = (|| {
        for file in &mut package.files {
            let bytes = load(file)?;
            if bytes.len() as u64 > LIMIT {
                return Err("Each package file must be between 1 byte and 64 MB.".into());
            }
            if bytes.starts_with(b"MZ") || bytes.starts_with(b"\x7fELF") || bytes.starts_with(b"#!")
            {
                package.entry.warning = true;
            }
            let digest = hash(&bytes);
            if file
                .checksum
                .as_ref()
                .is_some_and(|expected| !expected.eq_ignore_ascii_case(&digest))
            {
                return Err("Package checksum mismatch.".into());
            }
            file.checksum = Some(digest);
            file.size = bytes.len() as u64;
            let target = staging.join(archive::clean(&file.name)?);
            let mut parent = staging.clone();
            for segment in file.name.split('/').take(file.name.matches('/').count()) {
                parent.push(segment);
                if !parent.try_exists().map_err(io)? {
                    fs::create_dir(&parent).map_err(io)?;
                }
                reject_link(&parent)?;
            }
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(target)
                .and_then(|mut f| std::io::Write::write_all(&mut f, &bytes))
                .map_err(io)?;
        }
        package.installed_at = now();
        let record = serde_json::to_vec(&package).map_err(|e| e.to_string())?;
        let mut dest_meta = fs::File::create_new(staging.join(META)).map_err(io)?;
        std::io::Write::write_all(&mut dest_meta, &record).map_err(io)?;
        drop(dest_meta);
        validate_tree(&staging, &package)?;
        let _guard = STORAGE.lock().map_err(|_| "Storage unavailable")?;
        if dest.exists() || folder(base, &package.id, true).exists() {
            return Err("Already installed for this game.".into());
        }
        fs::rename(&staging, dest).map_err(io)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(staging);
    }
    result
}
fn manage(base: &Path, id: &str, action: &str) -> Result<(), String> {
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid package identifier.".into());
    }
    reject_link(base)?;
    let active = folder(base, id, true).is_dir();
    let path = folder(base, id, active);
    reject_link(path.parent().unwrap())?;
    reject_link(&path)?;
    let package = read_package(&path, active)?;
    match action {
        "enable" | "disable" => {
            let enable = action == "enable";
            if active == enable {
                return Ok(());
            }
            validate_tree(&path, &package)?;
            if enable {
                for file in &package.files {
                    let bytes = fs::read(path.join(&file.name)).map_err(io)?;
                    if Some(hash(bytes)) != file.checksum {
                        return Err("Package changed on disk. Reinstall before enabling.".into());
                    }
                }
            }
            let dest = folder(base, id, enable);
            fs::create_dir_all(dest.parent().unwrap()).map_err(io)?;
            reject_link(dest.parent().unwrap())?;
            fs::rename(path, dest).map_err(io)
        }
        "uninstall" => {
            validate_tree(&path, &package)?;
            fs::remove_dir_all(&path).map_err(io)
        }
        "folder" => std::process::Command::new(if cfg!(windows) {
            "explorer.exe"
        } else {
            "xdg-open"
        })
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(io),
        _ => Err("Unknown package action.".into()),
    }
}
#[tauri::command]
pub async fn manage_package(
    app: tauri::AppHandle,
    game_id: String,
    id: String,
    action: String,
) -> Result<Vec<Package>, String> {
    let base = root(&app, &game_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = STORAGE.lock().map_err(|_| "Storage unavailable")?;
        manage(&base, &id, &action)?;
        list(&base)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archives_require_one_real_library_drop() {
        let drops = Drops::default();
        let paths = ["pack.zip", "pack.RAR", "test.CT", "modx.JSON", "file.7z"]
            .map(|n| std::env::temp_dir().join(n));
        assert!(drops.record(&paths).is_empty());
        drops.activate(true);
        assert!(drops.consume(&paths[0]).is_err());
        assert_eq!(drops.record(&paths), paths[..2]);
        assert!(drops.consume(&paths[2]).is_err());
        assert!(drops.consume(&paths[3]).is_err());
        assert!(drops.consume(&paths[0]).is_ok());
        assert!(drops.consume(&paths[0]).is_err());
        drops.activate(false);
        assert!(drops.consume(&paths[1]).is_err());
    }
    const REPO: &str = "https://github.com/creator/example";
    #[test]
    fn declared_file_version_is_scoped_to_the_same_game() {
        let mut m = fixture("Example").manifest;
        assert!(!matches_file_version("Watch Dogs", Some("0.1.0.1"), &m));
        m.file_version = Some("0, 1, 0, 1".into());
        assert!(matches_file_version("Watch_Dogs", Some("0.1.0.1"), &m));
        assert!(!matches_file_version("Watch Dogs", Some("1.1.0.1"), &m));
        assert!(!matches_file_version("Another", Some("0.1.0.1"), &m));
    }
    fn fixture(name: &str) -> Entry {
        let repo = Repo {
            private: false,
            topics: vec!["mod-x-community".into()],
            owner: Owner {
                login: "creator".into(),
            },
            name: "example".into(),
            default_branch: "main".into(),
            html_url: REPO.into(),
            stargazers_count: 2,
            updated_at: "2026-01-01".into(),
        };
        let mut manifest=parse_manifest(br#"{"name":"Example","game":"Watch Dogs","game_version":"1.2","author":"Creator","description":"Offline","cheat_file":"tables/test.ct","mod_file":"common.json"}"#).unwrap();
        manifest.name = name.into();
        Entry {
            repo,
            manifest,
            warning: false,
        }
    }
    fn prepare(e: Entry, origin: &str) -> Result<Package, String> {
        Ok(Package {
            id: hash(format!("{origin}{}", e.manifest.name)),
            entry: e,
            enabled: false,
            installed_at: 0,
            backend: "test".into(),
            matches_watch_dogs: false,
            files: ["test.ct", "common.json"]
                .map(|n| Asset {
                    name: n.into(),
                    url: String::new(),
                    checksum: None,
                    size: 0,
                })
                .to_vec(),
        })
    }
    #[test]
    fn packages_are_independent_and_persistent() {
        let base =
            std::env::temp_dir().join(format!("modx-isolation-{}-{}", std::process::id(), now()));
        let a = prepare(fixture("First"), REPO).unwrap();
        let b = prepare(fixture("Second"), REPO).unwrap();
        for item in [&a, &b] {
            save(&base, item.clone(), |file| {
                Ok(file.name.as_bytes().to_vec())
            })
            .unwrap()
        }
        assert!(save(&base, a.clone(), |_| panic!()).is_err());
        assert_eq!(list(&base).unwrap().len(), 2);
        manage(&base, &a.id, "enable").unwrap();
        manage(&base, &b.id, "enable").unwrap();
        manage(&base, &a.id, "disable").unwrap();
        assert!(folder(&base, &b.id, true).join("test.ct").is_file());
        assert!(folder(&base, &a.id, false).join("common.json").is_file());
        manage(&base, &a.id, "uninstall").unwrap();
        let remaining = list(&base).unwrap();
        assert_eq!(remaining.len(), 1);
        assert!(remaining[0].enabled);
        assert_eq!(remaining[0].id, b.id);
        manage(&base, &b.id, "uninstall").unwrap();
        assert!(list(&base).unwrap().is_empty());
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn partial_download_and_modified_files_never_activate() {
        let base =
            std::env::temp_dir().join(format!("modx-failure-{}-{}", std::process::id(), now()));
        let package = prepare(fixture("First"), REPO).unwrap();
        assert!(
            save(&base, package.clone(), |file| if file.name == "test.ct" {
                Ok(vec![1])
            } else {
                Err("interrupted".into())
            })
            .is_err()
        );
        assert!(list(&base).unwrap().is_empty());
        save(&base, package.clone(), |_| Ok(vec![1])).unwrap();
        fs::write(
            folder(&base, &package.id, false).join("test.ct"),
            b"changed",
        )
        .unwrap();
        assert!(manage(&base, &package.id, "enable").is_err());
        assert!(!list(&base).unwrap()[0].enabled);
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn archive_topic_is_checked_locally() {
        let m = fixture("Local").manifest;
        let mut data = serde_json::json!({"topic":"mod-x-community"});
        assert!(local_repo(&data, &m).unwrap().html_url.is_empty());
        data["repository"] = serde_json::json!("https://github.com/creator/example");
        assert_eq!(local_repo(&data, &m).unwrap().html_url, REPO);
        data["topic"] = serde_json::json!("other");
        assert!(local_repo(&data, &m).is_err());
    }
    #[test]
    fn standalone_mod_is_supported() {
        let m=parse_manifest(br#"{"name":"Skin","game":"Game","game_version":"*","author":"A","description":"Skin","mod_file":"skin.dll"}"#).unwrap();
        assert!(m.warning());
        assert!(compatible("Game", &[], &m));
    }
}

fn reject_link(path: &Path) -> Result<(), String> {
    let meta = path.symlink_metadata().map_err(io)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("Reparse points are not allowed.".into());
        }
    }
    if meta.is_symlink() {
        return Err("Symlinks are not allowed.".into());
    }
    Ok(())
}
fn validate_tree(path: &Path, p: &Package) -> Result<(), String> {
    reject_link(path)?;
    for item in walkdir::WalkDir::new(path)
        .follow_root_links(false)
        .follow_links(false)
    {
        let item = item.map_err(|e| e.to_string())?;
        reject_link(item.path())?;
        if item.depth() == 0 {
            continue;
        }
        let relative = item
            .path()
            .strip_prefix(path)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let expected = if item.file_type().is_dir() {
            p.files
                .iter()
                .any(|f| f.name.starts_with(&format!("{relative}/")))
        } else {
            relative == META || p.files.iter().any(|f| f.name == relative)
        };
        if !expected {
            return Err("Move extra files out of this package before changing it.".into());
        }
    }
    Ok(())
}

fn declared_topic(json: &serde_json::Value) -> bool {
    json["topic"].as_str() == Some("mod-x-community")
        || json["topics"]
            .as_array()
            .is_some_and(|ts| ts.iter().any(|v| v == "mod-x-community"))
}

fn plan(a: &Archive, metadata: &[u8], repo: Repo, backend: &str) -> Result<Package, String> {
    let m=parse_manifest(metadata).ok_or("Invalid modx.json. Check the name, author, game, game_version, description and package files.")?;
    let mut files = Vec::new();
    let prefix = a.files[a.manifest].name.strip_suffix("modx.json").unwrap();
    let mut required = m
        .declared_files()?
        .into_iter()
        .map(|(name, sum)| (format!("{prefix}{name}"), sum))
        .collect::<std::collections::BTreeMap<_, _>>();
    let mut warning = m.warning();
    for member in &a.files {
        let checksum = required.remove(&member.name);
        if checksum.is_some() && member.size == 0 {
            return Err("Declared package file is empty.".into());
        }
        warning |= binary(&member.name);
        files.push(Asset {
            name: member.name.clone(),
            url: String::new(),
            size: member.size,
            checksum: checksum.flatten(),
        });
    }
    if let Some(missing) = required.keys().next() {
        return Err(format!("Archive is missing {missing}."));
    }
    let origin = if repo.html_url.is_empty() {
        &m.author
    } else {
        &repo.html_url
    };
    let id = hash(format!(
        "{}\n{}",
        origin.to_lowercase(),
        m.name.trim().to_lowercase()
    ));
    Ok(Package {
        id,
        entry: Entry {
            repo,
            manifest: m,
            warning,
        },
        files,
        enabled: false,
        installed_at: 0,
        backend: backend.into(),
        matches_watch_dogs: false,
    })
}

#[derive(Serialize)]
pub struct Imported {
    items: Vec<Package>,
    status: String,
}

fn local_repo(json: &serde_json::Value, m: &Manifest) -> Result<Repo, String> {
    if !declared_topic(json) {
        return Err("modx.json must declare the mod-x-community topic.".into());
    }
    let url = json["repository"]
        .as_str()
        .unwrap_or("")
        .trim()
        .trim_end_matches('/');
    let (owner, name) = if url.is_empty() {
        (m.author.as_str(), m.name.as_str())
    } else {
        repo_path(url)
            .and_then(|p| p.split_once('/'))
            .ok_or("Invalid GitHub repository in modx.json.")?
    };
    Ok(Repo {
        owner: Owner {
            login: owner.into(),
        },
        name: name.into(),
        html_url: url.into(),
        default_branch: String::new(),
        private: false,
        topics: vec!["mod-x-community".into()],
        stargazers_count: 0,
        updated_at: String::new(),
    })
}

fn extract(
    base: &Path,
    a: &Archive,
    metadata: &[u8],
    repo: Repo,
    reader: &dyn Extractor,
) -> Result<(), String> {
    let package = plan(a, metadata, repo, reader.label())?;
    save(base, package, |f| {
        let m = a
            .files
            .iter()
            .find(|m| m.name == f.name)
            .ok_or("Missing archive entry.")?;
        if m.name == a.files[a.manifest].name {
            return Ok(metadata.to_vec());
        }
        reader
            .read(a, m)
            .map_err(|e| format!("Extractor failed: {e}"))
    })
}

#[derive(Default)]
pub struct Drops(Mutex<Option<std::collections::HashMap<PathBuf, std::time::Instant>>>);
#[tauri::command]
pub fn library_active(state: tauri::State<'_, Drops>, active: bool) {
    state.activate(active);
}

impl Drops {
    fn activate(&self, active: bool) {
        *self.0.lock().unwrap() = active.then(Default::default);
    }
    pub fn record(&self, paths: &[PathBuf]) -> Vec<PathBuf> {
        let mut guard = self.0.lock().unwrap();
        let Some(pending) = guard.as_mut() else {
            return vec![];
        };
        pending.clear();
        paths
            .iter()
            .filter(|p| {
                p.is_absolute()
                    && p.extension().and_then(|v| v.to_str()).is_some_and(|e| {
                        e.eq_ignore_ascii_case("zip") || e.eq_ignore_ascii_case("rar")
                    })
            })
            .map(|p| {
                pending.insert(p.clone(), std::time::Instant::now());
                p.clone()
            })
            .collect()
    }
    fn consume(&self, path: &Path) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|pending| pending.remove(path))
            .filter(|t| t.elapsed().as_secs() < 300)
            .map(|_| ())
            .ok_or_else(|| "Drop a ZIP or RAR archive in the Library.".into())
    }
}

#[tauri::command]
pub async fn import_release(
    app: tauri::AppHandle,
    game_id: Option<String>,
    path: PathBuf,
) -> Result<Imported, String> {
    app.state::<Drops>().consume(&path)?;
    let ctx = app.clone();
    let (archive, metadata, tool) =
        tauri::async_runtime::spawn_blocking(move || -> Result<_, String> {
            tools::progress(&ctx, "Checking archive paths…");
            let a = Archive::open(path)?;
            let tool = tools::resolve(&ctx)
                .map_err(|reason| {
                    tools::progress(&ctx, &format!("{} · {reason}", tools::OFFLINE_LABEL))
                })
                .ok();
            let member = &a.files[a.manifest];
            if let Some(t) = &tool {
                tools::progress(&ctx, &format!("{} · Reading modx.json…", t.label));
                if let Ok(metadata) = t.read(&a, member) {
                    return Ok((a, metadata, tool));
                }
            }
            tools::progress(&ctx, "Offline Built-in · Reading modx.json…");
            let bytes = BuiltIn.read(&a, member)?;
            Ok((a, bytes, None))
        })
        .await
        .map_err(|e| e.to_string())??;
    let m = parse_manifest(&metadata).ok_or(
        "Invalid modx.json. Check the author, game, game_version, name, description and declared files."
    )?;
    let id = check_game(&app, game_id.as_deref(), &m)?;
    let base = root(&app, &id)?;
    let title = m.game.clone();
    let json: serde_json::Value = serde_json::from_slice(&metadata).map_err(|e| e.to_string())?;
    let repo = local_repo(&json, &m)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut reader: &dyn Extractor = tool
            .as_ref()
            .map(|t| t as &dyn Extractor)
            .unwrap_or(&BuiltIn);
        tools::progress(&app, &format!("{} · Extracting package…", reader.label()));
        if let Err(e) = extract(&base, &archive, &metadata, repo.clone(), reader) {
            if tool.is_none() || !e.starts_with("Extractor failed:") {
                return Err(e);
            }
            reader = &BuiltIn;
            tools::progress(&app, "Retrying with Offline Built-in…");
            extract(&base, &archive, &metadata, repo, reader)?;
        }
        let status = format!(
            "{title} · {} · Imported disabled. Source unverified.",
            reader.label()
        );
        tools::progress(&app, &status);
        Ok(Imported {
            items: list(&base)?,
            status,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod archive_tests {
    use super::*;
    fn package_zip(dir: &Path, manifest: &[u8], entries: &[(&str, &[u8])]) -> Archive {
        use std::io::Write;
        let path = dir.join("example.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        for (name, data) in std::iter::once(("modx.json", manifest)).chain(entries.iter().copied())
        {
            zip.start_file(
                format!("release/{name}"),
                zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Stored),
            )
            .unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        Archive::open(path).unwrap()
    }

    #[test]
    fn native_release_without_table_matches_only_the_bundled_files() {
        let dir = tempfile::tempdir().unwrap();
        let metadata = include_bytes!("../../watchdogs/modx.json");
        let dll = include_bytes!("../../watchdogs/WatchDogs.dll");
        let archive = package_zip(
            dir.path(),
            metadata,
            &[
                ("WatchDogs.dll", dll),
                ("LICENSE", include_bytes!("../../watchdogs/LICENSE")),
            ],
        );
        let manifest = parse_manifest(metadata).unwrap();
        let repo = local_repo(&serde_json::from_slice(metadata).unwrap(), &manifest).unwrap();
        extract(dir.path(), &archive, metadata, repo, &BuiltIn).unwrap();
        let installed = list(dir.path()).unwrap().pop().unwrap();
        assert!(installed.entry.warning);
        assert!(!installed.matches_watch_dogs);
        manage(dir.path(), &installed.id, "enable").unwrap();
        let enabled = list(dir.path()).unwrap().pop().unwrap();
        assert_eq!(
            enabled.matches_watch_dogs,
            cfg!(all(windows, target_arch = "x86_64"))
        );
        let root = folder(dir.path(), &enabled.id, true).join("release");
        let mut changed = dll.to_vec();
        changed[0] ^= 1;
        fs::write(root.join("WatchDogs.dll"), changed).unwrap();
        assert!(!list(dir.path()).unwrap()[0].matches_watch_dogs);
        fs::write(root.join("WatchDogs.dll"), dll).unwrap();
        fs::write(root.join("modx.json"), b"{}").unwrap();
        assert!(!list(dir.path()).unwrap()[0].matches_watch_dogs);
    }

    #[test]
    fn mixed_files_verify_checksums_and_preserve_folders() {
        let dir = tempfile::tempdir().unwrap();
        let mut doc = serde_json::json!({"name":"Mixed","game":"Example","game_version":"*","author":"A","description":"Test","topic":"mod-x-community","files":[
            {"role":"cheat","path":"bin/Example.dll","sha256":hash(b"fixture")},
            {"role":"mod","path":"assets/example.xyz"},
            {"role":"support","path":"config/settings.ini"}
        ]});
        let metadata = serde_json::to_vec(&doc).unwrap();
        let archive = package_zip(
            dir.path(),
            &metadata,
            &[
                ("bin/Example.dll", b"fixture"),
                ("assets/example.xyz", b"xyz"),
                ("config/settings.ini", b"settings"),
                ("LICENSE", b"license"),
            ],
        );
        let repo = local_repo(&doc, &parse_manifest(&metadata).unwrap()).unwrap();
        doc["files"][0]["sha256"] = serde_json::json!(hash(b"wrong"));
        assert!(
            extract(
                dir.path(),
                &archive,
                &serde_json::to_vec(&doc).unwrap(),
                repo.clone(),
                &BuiltIn
            )
            .is_err()
        );
        doc["files"][1]["path"] = serde_json::json!("missing");
        assert!(
            plan(
                &archive,
                &serde_json::to_vec(&doc).unwrap(),
                repo.clone(),
                "test"
            )
            .is_err()
        );
        for name in ["../bad", "BIN/Example.dll", "modx.json", "C:/bad"] {
            doc["files"][1]["path"] = serde_json::json!(name);
            assert!(parse_manifest(&serde_json::to_vec(&doc).unwrap()).is_none());
        }
        extract(dir.path(), &archive, &metadata, repo, &BuiltIn).unwrap();
        let item = list(dir.path()).unwrap().pop().unwrap();
        assert!(item.entry.warning && !item.enabled && !item.matches_watch_dogs);
        assert_eq!(item.files.len(), 5);
        assert_eq!(
            fs::read(folder(dir.path(), &item.id, false).join("release/assets/example.xyz"))
                .unwrap(),
            b"xyz"
        );
    }

    fn verify(ext: &str, reader: &dyn Extractor) {
        let path =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/fixtures/package.{ext}"));
        let original = fs::read(&path).unwrap();
        let archive = Archive::open(path.clone()).unwrap();
        let metadata = reader
            .read(&archive, &archive.files[archive.manifest])
            .unwrap();
        let manifest = parse_manifest(&metadata).unwrap();
        assert!(compatible("Example", &["1.2".into()], &manifest));
        assert!(!compatible("Wrong", &["1.2".into()], &manifest));
        assert!(!compatible("Example", &["2.0".into()], &manifest));
        let json = serde_json::from_slice(&metadata).unwrap();
        assert!(declared_topic(&json));
        let repo = local_repo(&json, &manifest).unwrap();
        let base = tempfile::tempdir().unwrap();
        extract(base.path(), &archive, &metadata, repo, reader).unwrap();
        let package = list(base.path()).unwrap().pop().unwrap();
        assert_eq!(package.backend, reader.label());
        assert_eq!(package.files.len(), 2);
        manage(base.path(), &package.id, "enable").unwrap();
        let content = fs::read_to_string(
            folder(base.path(), &package.id, true).join("payload/tables/example.json"),
        )
        .unwrap();
        assert_eq!(content.trim(), r#"{"fixture":true}"#);
        manage(base.path(), &package.id, "disable").unwrap();
        manage(base.path(), &package.id, "uninstall").unwrap();
        assert_eq!(fs::read(path).unwrap(), original);
    }
    #[test]
    fn offline_archives() {
        for ext in ["zip", "rar"] {
            verify(ext, &BuiltIn)
        }
    }
    #[test]
    fn reject_bad_paths_and_non_archives() {
        for bad in [
            "../file",
            "C:/test",
            "\\\\server\\share",
            "/abs",
            "x/../a",
            "a:b",
            "con.txt",
            "aaa\\..\\b",
            "foo//b",
            "modx-install.json",
        ] {
            assert!(archive::clean(bad).is_err(), "{bad}")
        }
        assert!(
            Archive::open(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml")).is_err()
        );
    }
    #[test]
    #[ignore = "requires local archive tools"]
    fn external_archives() {
        let tool = tools::installed().unwrap();
        eprintln!("Testing {}", tool.label);
        for ext in ["rar", "zip"] {
            verify(ext, &tool)
        }
        #[cfg(windows)]
        for name in ["UnRAR.exe", "WinRAR.exe"] {
            let path = PathBuf::from("C:/Program Files/WinRAR").join(name);
            if path.exists() {
                eprintln!("Testing {name}");
                verify(
                    "rar",
                    &tools::Tool {
                        path,
                        label: "WinRAR/UnRAR",
                    },
                );
            }
        }
    }
}
