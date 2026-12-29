use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use std::path::PathBuf;
pub struct BattleNetProvider;
impl GameProvider for BattleNetProvider {
    fn source(&self) -> GameSource {
        GameSource::Battlenet
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        let script = r#"$roots=@('HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall');foreach($r in $roots){Get-ChildItem $r -ErrorAction SilentlyContinue|%{$p=Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;if($p.UninstallString-match 'Blizzard Uninstaller'-and $p.DisplayName-ne 'Battle.net'-and $p.InstallLocation){$uid='';if($p.UninstallString-match '--uid=([^\s\"]+)'){$uid=$Matches[1]};Write-Output("{0}`t{1}`t{2}"-f $p.DisplayName,$p.InstallLocation,$uid)}}}"#;
        let mut games = Vec::new();
        for line in super::powershell(script)?.lines() {
            let p: Vec<_> = line.splitn(3, '\t').collect();
            if p.len() < 2 {
                continue;
            }
            let install = PathBuf::from(p[1]);
            if install.is_dir() {
                let id = p
                    .get(2)
                    .filter(|x| !x.is_empty())
                    .map(|x| x.to_string())
                    .unwrap_or_else(|| crate::detection::identity::slug(p[0]));
                games.push(super::game(
                    GameSource::Battlenet,
                    Some(id.clone()),
                    p[0].into(),
                    install,
                    None,
                    Some(format!("battlenet://{id}")),
                ));
            }
        }
        Ok(games)
    }
}
