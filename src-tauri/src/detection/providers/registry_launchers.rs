use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use std::path::PathBuf;
pub struct RegistryLauncherProvider {
    source: GameSource,
    publisher: &'static str,
}
impl RegistryLauncherProvider {
    pub fn ea() -> Self {
        Self {
            source: GameSource::Ea,
            publisher: "^(Electronic Arts|EA)$",
        }
    }
    pub fn rockstar() -> Self {
        Self {
            source: GameSource::Rockstar,
            publisher: "^Rockstar Games$",
        }
    }
}
fn is_launcher(source: &GameSource, title: &str) -> bool {
    let title = title.to_ascii_lowercase();
    match source {
        GameSource::Ea => title == "ea app" || title.contains("origin"),
        GameSource::Rockstar => title.contains("launcher") || title.contains("social club"),
        _ => false,
    }
}
impl GameProvider for RegistryLauncherProvider {
    fn source(&self) -> GameSource {
        self.source.clone()
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        let script = format!(
            r#"$roots=@('HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall');foreach($r in $roots){{Get-ChildItem $r -ErrorAction SilentlyContinue|%{{$p=Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;if($p.Publisher-match '{}' -and $p.DisplayName-and $p.InstallLocation){{Write-Output("{{0}}`t{{1}}`t{{2}}"-f $_.PSChildName,$p.DisplayName,$p.InstallLocation)}}}}}}"#,
            self.publisher
        );
        let mut games = Vec::new();
        for line in super::powershell(&script)?.lines() {
            let p: Vec<_> = line.splitn(3, '\t').collect();
            if p.len() < 3 {
                continue;
            }
            if is_launcher(&self.source, p[1]) {
                continue;
            }
            let install = PathBuf::from(p[2]);
            if install.is_dir() {
                games.push(super::game(
                    self.source.clone(),
                    Some(p[0].into()),
                    p[1].into(),
                    install,
                    None,
                    None,
                ));
            }
        }
        Ok(games)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn launchers_are_not_games() {
        assert!(is_launcher(&GameSource::Ea, "EA app"));
        assert!(is_launcher(
            &GameSource::Rockstar,
            "Rockstar Games Launcher"
        ));
        assert!(!is_launcher(&GameSource::Ea, "The Sims 4"));
    }
}
