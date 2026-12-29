$ErrorActionPreference = 'Stop'

$workspaceRoot = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $workspaceRoot 'Release'
$debugRoot = Join-Path $releaseRoot 'Debug'
$cliRoot = Join-Path $releaseRoot 'CLI'
$msiRoot = Join-Path $workspaceRoot 'src-tauri\target\release\bundle\msi'
$debugExe = Join-Path $workspaceRoot 'src-tauri\target\debug\modx.exe'

$installer = Get-ChildItem -LiteralPath $msiRoot -Filter 'ModX_*_x64_en-US.msi' -File |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw 'Build the Windows MSI before staging Release.' }
if (-not (Test-Path -LiteralPath $debugExe -PathType Leaf)) {
    throw 'Build the debug app before staging Release.'
}

foreach ($folder in @($releaseRoot, $debugRoot, $cliRoot,
        (Join-Path $debugRoot 'watchdogs'), (Join-Path $debugRoot 'licenses'))) {
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
}

Copy-Item -LiteralPath $installer.FullName -Destination (Join-Path $releaseRoot $installer.Name) -Force
Copy-Item -LiteralPath $debugExe -Destination (Join-Path $debugRoot 'modx.exe') -Force
foreach ($name in @('WatchDogs.dll', 'modx.json', 'LICENSE')) {
    Copy-Item -LiteralPath (Join-Path $workspaceRoot "src-tauri\watchdogs\$name") `
        -Destination (Join-Path $debugRoot "watchdogs\$name") -Force
}
Copy-Item -LiteralPath (Join-Path $workspaceRoot 'src-tauri\licenses\unrar-rs.txt') `
    -Destination (Join-Path $debugRoot 'licenses\unrar-rs.txt') -Force
Copy-Item -LiteralPath (Join-Path $workspaceRoot 'src-tauri\licenses\ZGameLib-LICENSE.txt') `
    -Destination (Join-Path $debugRoot 'licenses\ZGameLib-LICENSE.txt') -Force
foreach ($name in @('modx-cli.mjs', 'package.json', 'README.md')) {
    Copy-Item -LiteralPath (Join-Path $workspaceRoot "cli\$name") `
        -Destination (Join-Path $cliRoot $name) -Force
}

@'
Mod X local builds

The MSI at this folder's root is the local Windows installer.
Debug\modx.exe is the debug app; keep its watchdogs and licenses folders beside it.
CLI\ contains the standalone creator CLI. Run it with Node.js 20 or newer.
This entire Release folder is ignored by Git and is not published automatically.
'@ | Set-Content -LiteralPath (Join-Path $releaseRoot 'README.txt') -Encoding UTF8

Write-Output "Staged local builds in $releaseRoot"
