use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
pub struct XboxProvider;

fn xml_text(content: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = content.find(&open)? + open.len();
    let end = content[start..].find(&close)? + start;
    Some(content[start..end].trim().to_string()).filter(|v| !v.is_empty())
}
fn valid_product_id(value: &str) -> bool {
    value.len() == 12
        && value.bytes().all(|b| b.is_ascii_alphanumeric())
        && value.bytes().any(|b| b.is_ascii_alphabetic())
}
fn product_id(install: &std::path::Path) -> Option<String> {
    for base in [install.to_path_buf(), install.join("Content")] {
        for name in ["MicrosoftGame.config", "MicrosoftGame.Config"] {
            let Ok(content) = std::fs::read_to_string(base.join(name)) else {
                continue;
            };
            if let Some(id) = xml_text(&content, "StoreId").filter(|id| valid_product_id(id)) {
                return Some(id);
            }
        }
    }
    None
}

fn xml_attribute(content: &str, element: &str, attribute: &str) -> Option<String> {
    let open = format!("<{element}");
    let start = content.match_indices(&open).find_map(|(start, _)| {
        content
            .as_bytes()
            .get(start + open.len())
            .filter(|next| next.is_ascii_whitespace() || **next == b'>' || **next == b'/')
            .map(|_| start)
    })?;
    let end = content[start..].find('>')? + start;
    let tag = &content[start..=end];
    let marker = format!("{attribute}=");
    let value_start = tag.find(&marker)? + marker.len();
    let quote = tag[value_start..].chars().next()?;
    if quote != '\'' && quote != '"' {
        return None;
    }
    let value_start = value_start + quote.len_utf8();
    let value_end = tag[value_start..].find(quote)? + value_start;
    let value = tag[value_start..value_end]
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    (!value.trim().is_empty()).then_some(value)
}

fn install_root(config_path: &Path) -> Option<PathBuf> {
    let parent = config_path.parent()?;
    if parent.file_name().is_some_and(|name| name.eq_ignore_ascii_case("Content")) {
        parent.parent().map(Path::to_path_buf)
    } else {
        Some(parent.to_path_buf())
    }
}

fn xbox_library_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    #[cfg(target_os = "windows")]
    for letter in b'A'..=b'Z' {
        let drive = PathBuf::from(format!("{}:\\", letter as char));
        if !drive.is_dir() {
            continue;
        }
        roots.extend([
            drive.join("XboxGames"),
            drive.join("Xbox"),
            drive.join("Games").join("Xbox"),
            drive.join("Games").join("XboxGames"),
            drive.join("Program Files").join("ModifiableWindowsApps"),
        ]);
        if let Ok(entries) = std::fs::read_dir(drive.join("Games")) {
            roots.extend(entries.flatten().filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                (entry.path().is_dir() && (name.contains("xbox") || name.contains("game pass")))
                    .then_some(entry.path())
            }));
        }
    }
    roots.retain(|root| root.is_dir());
    roots.sort();
    roots.dedup();
    roots
}

fn xbox_manifest_games() -> Vec<DetectedGame> {
    let mut games = Vec::new();
    let mut seen = HashSet::new();
    for root in xbox_library_roots() {
        for entry in walkdir::WalkDir::new(&root)
            .max_depth(5)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                entry.depth() == 0
                    || !entry.file_type().is_dir()
                    || ![".gaming", "gamesaves", "shaders", "cache", "temp"]
                        .contains(&entry.file_name().to_string_lossy().to_ascii_lowercase().as_str())
            })
            .flatten()
            .filter(|entry| {
                entry.file_type().is_file()
                    && entry.file_name().to_string_lossy().eq_ignore_ascii_case("MicrosoftGame.config")
            })
        {
            let Some(install) = install_root(entry.path()) else { continue };
            let Ok(canonical) = install.canonicalize() else { continue };
            let key = canonical.to_string_lossy().to_ascii_lowercase();
            if !seen.insert(key) {
                continue;
            }
            let Ok(config) = std::fs::read_to_string(entry.path()) else { continue };
            let folder_title = install.file_name().map(|name| name.to_string_lossy().into_owned());
            let title = xml_attribute(&config, "ShellVisuals", "DefaultDisplayName")
                .filter(|value| !value.starts_with("ms-resource:"))
                .or(folder_title)
                .or_else(|| xml_attribute(&config, "Identity", "Name"))
                .unwrap_or_default();
            if title.trim().is_empty() {
                continue;
            }
            let source_id = product_id(&install).or_else(|| {
                xml_text(&config, "TitleId").filter(|value| !value.is_empty())
            });
            let preferred_exe = xml_attribute(&config, "Executable", "Name").and_then(|name| {
                walkdir::WalkDir::new(&install)
                    .max_depth(8)
                    .follow_links(false)
                    .into_iter()
                    .flatten()
                    .find(|entry| {
                        entry.file_type().is_file()
                            && entry.file_name().to_string_lossy().eq_ignore_ascii_case(&name)
                    })
                    .map(|entry| entry.path().to_path_buf())
            });
            games.push(super::game(
                GameSource::Xbox,
                source_id,
                title,
                install,
                preferred_exe,
                None,
            ));
        }
    }
    games
}

impl GameProvider for XboxProvider {
    fn source(&self) -> GameSource {
        GameSource::Xbox
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        let script = r#"$start=@{};Get-StartApps -ErrorAction SilentlyContinue|%{$start[$_.AppID]=$_.Name};Get-AppxPackage|%{$pkg=$_;try{$m=Get-AppxPackageManifest $pkg.PackageFullName;$apps=$m.Package.Applications.Application;$a=if($apps-is[array]){$apps[0]}else{$apps};if($a-and $a.Id){$aumid="$($pkg.PackageFamilyName)!$($a.Id)";$name=$m.Package.Properties.DisplayName;if(-not $name-or $name-match 'ms-resource'){$name=$start[$aumid]};$loc=$pkg.InstallLocation;$mgc=Test-Path "$loc\MicrosoftGame.config";if($name-and($a.Id-eq 'Game'-or $mgc)){Write-Output("{0}`t{1}`t{2}`t{3}"-f $name,$aumid,$pkg.Name,$loc)}}}catch{}}"#;
        let mut games = Vec::new();
        for line in super::powershell(script)?.lines() {
            let p: Vec<_> = line.splitn(4, '\t').collect();
            if p.len() < 3 {
                continue;
            }
            let install = PathBuf::from(p.get(3).copied().unwrap_or(""));
            let source_id = product_id(&install).unwrap_or_else(|| p[2].to_string());
            let mut g = super::game(
                GameSource::Xbox,
                Some(source_id),
                p[0].into(),
                install,
                None,
                Some(format!(r"shell:AppsFolder\{}", p[1])),
            );
            g.installed = true;
            games.push(g);
        }
        games.extend(xbox_manifest_games());
        Ok(games)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_store_ids() {
        assert!(valid_product_id("9ABCDEFGHJKL"));
        assert!(!valid_product_id("Microsoft.Game"));
    }
}
