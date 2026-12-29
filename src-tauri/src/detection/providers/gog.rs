use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use std::path::PathBuf;
pub struct GogProvider;
impl GameProvider for GogProvider {
    fn source(&self) -> GameSource {
        GameSource::Gog
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        let script = r#"$roots=@('HKLM:\SOFTWARE\WOW6432Node\GOG.com\Games','HKLM:\SOFTWARE\GOG.com\Games');foreach($r in $roots){if(Test-Path $r){Get-ChildItem $r|%{$p=Get-ItemProperty $_.PSPath;if($p.gameName-and $p.path-and -not $p.dependsOn){Write-Output("{0}`t{1}`t{2}`t{3}"-f $_.PSChildName,$p.gameName,$p.path,$p.exe)}}}}"#;
        let mut games = Vec::new();
        for line in super::powershell(script)?.lines() {
            let p: Vec<_> = line.splitn(4, '\t').collect();
            if p.len() < 3 {
                continue;
            }
            let install = PathBuf::from(p[2]);
            if !install.is_dir() {
                continue;
            }
            let exe = p.get(3).filter(|x| !x.is_empty()).map(|x| {
                let q = PathBuf::from(x);
                if q.is_absolute() { q } else { install.join(q) }
            });
            games.push(super::game(
                GameSource::Gog,
                Some(p[0].into()),
                p[1].into(),
                install,
                exe,
                None,
            ));
        }
        Ok(games)
    }
}
