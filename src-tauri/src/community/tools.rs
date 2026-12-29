use super::*;
use reqwest::blocking::Client;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::time::Duration;
use std::{
    io::{Cursor, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::Mutex,
};
use tauri::Emitter;

const RELEASE: &str = "26.06";
const SYSTEM: &str = "System 7-Zip";
const CACHED: &str = "Auto-provisioned 7-Zip";
const RAR: &str = "WinRAR/UnRAR";
pub const OFFLINE_LABEL: &str = "Offline Built-in";
static SETUP: Mutex<()> = Mutex::new(());

pub fn progress(app: &tauri::AppHandle, msg: &str) {
    eprintln!("[Community] {msg}");
    let _ = app.emit("community-extractor", msg);
}
fn tool_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    #[cfg(target_os = "linux")]
    let base = app
        .path()
        .home_dir()
        .map_err(|e| e.to_string())?
        .join(".local/share");
    #[cfg(not(target_os = "linux"))]
    let base = app.path().local_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join("ModX/tools"))
}
pub(super) fn command(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(Stdio::null()).stderr(Stdio::null());
    cmd
}

fn supports_rar(path: &Path) -> bool {
    let Ok(output) = command(path).arg("i").output() else {
        return false;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    output.status.success()
        && text
            .split_whitespace()
            .any(|s| s.eq_ignore_ascii_case("rar"))
        && text
            .split_whitespace()
            .any(|s| s.eq_ignore_ascii_case("rar5"))
}
#[derive(Clone, Debug)]
pub struct Tool {
    pub path: PathBuf,
    pub label: &'static str,
}
pub(super) fn installed() -> Option<Tool> {
    let mut dirs: Vec<_> = std::env::var_os("PATH")
        .map(|p| {
            std::env::split_paths(&p)
                .filter(|p| p.is_absolute())
                .collect()
        })
        .unwrap_or_default();
    #[cfg(windows)]
    {
        use winreg::{RegKey, enums::*};
        for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
            for name in ["7-Zip", "WinRAR"] {
                if let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE)
                    .open_subkey_with_flags(format!("SOFTWARE\\{name}"), KEY_READ | view)
                {
                    for field in ["Path", "exe64", "exe32", ""] {
                        if let Ok(s) = key.get_value::<String, _>(field) {
                            let mut p = PathBuf::from(s.trim_matches('"'));
                            if p.is_file() {
                                p.pop();
                            }
                            if p.is_absolute() {
                                dirs.push(p)
                            }
                        }
                    }
                }
            }
        }
        for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
            if let Some(base) = std::env::var_os(var) {
                for sub in ["7-Zip", "WinRAR"] {
                    dirs.push(PathBuf::from(&base).join(sub))
                }
            }
        }
    }
    #[cfg(not(windows))]
    dirs.extend(["/usr/local/bin", "/usr/bin", "/bin", "/opt/7zip"].map(PathBuf::from));
    let names: &[&str] = if cfg!(windows) {
        &["7z.exe", "UnRAR.exe", "WinRAR.exe"]
    } else {
        &["7zzs", "7zz", "7z", "unrar"]
    };
    for name in names {
        for dir in &dirs {
            let path = dir.join(name);
            if !path.is_file() {
                continue;
            }
            if name.starts_with('7') {
                if supports_rar(&path) {
                    return Some(Tool {
                        path,
                        label: SYSTEM,
                    });
                }
            } else if *name == "WinRAR.exe"
                || command(&path).output().is_ok_and(|o| {
                    String::from_utf8_lossy(&o.stdout)
                        .to_uppercase()
                        .contains("UNRAR")
                })
            {
                return Some(Tool { path, label: RAR });
            }
        }
    }
    None
}

fn asset(os: &str, cpu: &str) -> Result<(&'static str, &'static str), String> {
    let item = match (os, cpu) {
        ("windows", "x86_64") => (
            "7z2606-x64.exe",
            "9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec",
        ),
        ("windows", "aarch64") => (
            "7z2606-arm64.exe",
            "036a00d478ef81f4b4b85fb37b0f934d558341f3f51aa7d36d2a26454740e625",
        ),
        ("windows", "x86") => (
            "7z2606.exe",
            "5e38f80c3752de43887e7a99ad10668c14bf64dcc929a636510b54616ea7dec7",
        ),
        ("linux", "x86_64") => (
            "7z2606-linux-x64.tar.xz",
            "2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e",
        ),
        ("linux", "aarch64") => (
            "7z2606-linux-arm64.tar.xz",
            "edcc408aacce77da5223728f2eceb5e9f6dc713b8a9df934ad21e2a7f7560627",
        ),
        ("linux", "arm") => (
            "7z2606-linux-arm.tar.xz",
            "aeac17d8740c10419fb15759d2831a5221e7b8c0fd3f665cb0564fcec5832c59",
        ),
        ("linux", "x86") => (
            "7z2606-linux-x86.tar.xz",
            "53b527b3e5e1e7107abdbfce78bf16ca325b42e78e0b94c17dea1880cbef2e74",
        ),
        _ => return Err("No standalone 7-Zip build for this platform".into()),
    };
    Ok(item)
}
type Binaries = BTreeMap<String, Vec<u8>>;
fn unpack_tools(name: &str, bytes: &[u8]) -> Result<Binaries, String> {
    let mut files = Binaries::new();
    if name.ends_with(".exe") {
        // Read the embedded 7z stream. Never execute the Windows installer.
        let mut reader = bytes
            .windows(6)
            .enumerate()
            .filter(|(_, b)| *b == b"7z\xbc\xaf\x27\x1c")
            .find_map(|(pos, _)| {
                sevenz_rust2::ArchiveReader::new(
                    Cursor::new(&bytes[pos..]),
                    sevenz_rust2::Password::empty(),
                )
                .ok()
            })
            .ok_or("The official installer has no readable 7z stream")?;
        reader
            .for_each_entries(|entry, reader| {
                if matches!(entry.name(), "7z.exe" | "7z.dll") {
                    let mut buf = Vec::new();
                    reader.read_to_end(&mut buf)?;
                    files.insert(entry.name().into(), buf);
                } else {
                    std::io::copy(reader, &mut std::io::sink())?;
                }
                Ok(true)
            })
            .map_err(|e| e.to_string())?;
        if files.len() != 2 {
            return Err("Missing 7z.exe or 7z.dll".into());
        }
    } else {
        let mut archive = tar::Archive::new(lzma_rust2::XzReader::new(bytes, false));
        for entry in archive.entries().map_err(|e| e.to_string())? {
            let mut entry = entry.map_err(|e| e.to_string())?;
            let member = entry
                .path()
                .map_err(|e| e.to_string())?
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            if entry.header().entry_type().is_file() && matches!(member.as_str(), "7zzs" | "7zz") {
                let mut buf = Vec::new();
                entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
                files.insert(member, buf);
            }
        }
        if files.contains_key("7zzs") {
            files.remove("7zz");
        }
        if files.is_empty() {
            return Err("Missing standalone Linux CLI".into());
        }
    }
    Ok(files)
}

fn obtain(name: &str, digest: &str, report: &dyn Fn(&str)) -> Result<Binaries, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(4))
        .user_agent("ModX community archive reader")
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())?;
    let mut res = client
        .get(format!(
            "https://github.com/ip7z/7zip/releases/download/{RELEASE}/{name}"
        ))
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| "GitHub download unavailable")?;
    let size = res.content_length().unwrap_or(0);
    let mut buf = [0u8; 65536];
    let mut bytes = Vec::new();
    loop {
        let n = res.read(&mut buf).map_err(|_| "Interrupted download")?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&buf[..n]);
        if bytes.len() > 16 * 1024 * 1024 {
            return Err("Unexpected tool size".into());
        }
        if size > 0 {
            report(&format!(
                "Downloading 7-Zip {RELEASE} · {}%",
                bytes.len() as u64 * 100 / size
            ))
        } else {
            report(&format!(
                "Downloading 7-Zip {RELEASE} · {} KB",
                bytes.len() / 1024
            ))
        }
    }
    report("Verifying 7-Zip SHA-256…");
    if format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err("7-Zip checksum mismatch".into());
    }
    report("Unpacking standalone 7-Zip…");
    unpack_tools(name, &bytes)
}
fn cached(dir: &Path) -> Option<Tool> {
    let stamp = fs::read(dir.join("7zip-26.06.json")).ok()?;
    let sums: BTreeMap<String, String> = serde_json::from_slice(&stamp).ok()?;
    let names: &[&str] = if cfg!(windows) {
        &["7z.exe", "7z.dll"]
    } else if sums.contains_key("7zzs") {
        &["7zzs"]
    } else {
        &["7zz"]
    };
    for name in names {
        let file = dir.join(name);
        if !file.symlink_metadata().ok()?.is_file()
            || sums.get(*name)? != &format!("{:x}", Sha256::digest(fs::read(&file).ok()?))
        {
            return None;
        }
    }
    let path = dir.join(names[0]);
    supports_rar(&path).then_some(Tool {
        path,
        label: CACHED,
    })
}
fn provision(dir: &Path, report: &dyn Fn(&str)) -> Result<Tool, String> {
    let (name, digest) = asset(std::env::consts::OS, std::env::consts::ARCH)?;
    let files = obtain(name, digest, report)?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut sums = BTreeMap::new();
    for (name, data) in files {
        let mut f = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        f.write_all(&data).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            f.as_file()
                .set_permissions(fs::Permissions::from_mode(0o755))
                .map_err(|e| e.to_string())?;
        }
        f.persist(dir.join(&name)).map_err(|e| e.to_string())?;
        sums.insert(name, format!("{:x}", Sha256::digest(&data)));
    }
    fs::write(
        dir.join("7zip-26.06.json"),
        serde_json::to_vec(&sums).unwrap(),
    )
    .map_err(|e| e.to_string())?;
    cached(dir).ok_or("7-Zip RAR support check failed".into())
}
pub fn resolve(app: &tauri::AppHandle) -> Result<Tool, String> {
    let _lock = SETUP.lock().map_err(|_| "Extractor busy")?;
    progress(app, "Checking archive tools…");
    if let Some(tool) = installed() {
        return Ok(tool);
    }
    let dir = tool_dir(app)?;
    if let Some(tool) = cached(&dir) {
        return Ok(tool);
    }
    progress(app, "Getting official 7-Zip 26.06…");
    provision(&dir, &|msg| progress(app, msg))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "network verification of pinned upstream binaries"]
    fn verify_provisioning() {
        let temp = tempfile::tempdir().unwrap();
        let tool = provision(temp.path(), &|_| {}).unwrap();
        assert_eq!(tool.label, CACHED);
        assert!(cached(temp.path()).is_some());
        for (os, cpu) in [
            ("linux", "x86_64"),
            ("linux", "aarch64"),
            ("windows", "aarch64"),
        ] {
            let (file, sha) = asset(os, cpu).unwrap();
            eprintln!("Verifying {file}");
            assert!(!obtain(file, sha, &|_| {}).unwrap().is_empty());
        }
    }
}
