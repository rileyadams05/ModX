use crate::detection::{
    model::{DetectedGame, GameSource},
    provider::GameProvider,
};
use std::path::PathBuf;
pub struct UbisoftProvider;
impl GameProvider for UbisoftProvider {
    fn source(&self) -> GameSource {
        GameSource::Ubisoft
    }
    fn scan(&self) -> Result<Vec<DetectedGame>, String> {
        let script = r#"$roots=@('HKLM:\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs','HKLM:\SOFTWARE\Ubisoft\Launcher\Installs');foreach($r in $roots){if(Test-Path $r){Get-ChildItem $r|%{$id=$_.PSChildName;$p=Get-ItemProperty $_.PSPath;$u=Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Uplay Install $id" -ErrorAction SilentlyContinue;if(-not $u){$u=Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Uplay Install $id" -ErrorAction SilentlyContinue};if($p.InstallDir-and $u.DisplayName){Write-Output("{0}`t{1}`t{2}"-f $id,$u.DisplayName,$p.InstallDir)}}}}"#;
        let mut games = Vec::new();
        for line in super::powershell(script)?.lines() {
            let p: Vec<_> = line.splitn(3, '\t').collect();
            if p.len() < 3 {
                continue;
            }
            let install = PathBuf::from(p[2]);
            if install.is_dir() {
                games.push(super::game(
                    GameSource::Ubisoft,
                    Some(p[0].into()),
                    p[1].into(),
                    install,
                    None,
                    Some(format!("uplay://launch/{}/0", p[0])),
                ));
            }
        }
        Ok(games)
    }
}
