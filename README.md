# Mod X

Mod X is a free, community-driven Windows trainer library built with Rust, Tauri 2, React, and TypeScript.

[<img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" width="180">](https://buymeacoffee.com/BUDM4N)

Support is completely optional. If you’d like to leave a tip, you can do that there. You’ll also find links to my socials on the same page.

The desktop app automatically discovers installed games from Steam, Epic Games, GOG, Ubisoft Connect, Xbox/Microsoft Store, Battle.net, EA app, and Rockstar launcher metadata. It normalizes duplicate store installations into one logical game, matches them against the authoritative Mod X catalogue, caches store artwork, and keeps community-table publishing separate from official support state. A manual executable picker is available only as a fallback.

On startup Mod X scans launcher manifests, registry records, and Windows packages, then immediately applies the validated catalogue cached in `%LOCALAPPDATA%\ModX\modx.db`. A background revision check can replace that cache without rebuilding the application. Unknown games remain visible as unknown; explicit supported, unsupported, no-trainer, store, and build states come only from Mod X manifests.

Unsupported catalogue games can be hidden individually from the game-card context menu or selected in bulk. Hidden logical game IDs are stored separately in SQLite and can be restored from Settings without changing catalogue support or installation records.

Community table execution is intentionally not connected yet; the trust, package-validation, and runtime boundaries must be implemented before community `.CT` files are allowed to run.

## Built-in and community packages

Open a game and choose **Mod X** for the maintainer’s tested cheats. The desktop build reads those definitions from `catalogue/catalogue.json`. Rebuild after updating the bundled catalogue.

Drop one or more ZIP or RAR releases in Games. Mod X matches each manifest to an installed game. To target a specific game, open its Library page first. Choose **Community** to manage its packages. Mod X leaves the downloads untouched, checks `modx.json` first and imports each matching package into its own disabled folder. It never executes package contents.

**Enable** and **Disable** move each package independently between the game’s Enabled and Disabled directories under `ModX/Community` in local application data. Use **Open folder** to access files with your loader. **Uninstall** removes only that package. Move any personal files out of the package directory first.

## Creator CLI

Creator tools live outside the player app. The standalone [Mod X Creator CLI](cli/README.md) lets your AI import existing cheat or mod files of any format, define the Community controls and overlay in `modx.json`, and revise the live Creator preview. The preview begins empty until files and a design are added. Once you approve the design, your AI packages `modx.json` and the declared files in a ZIP or RAR. The app extracts the package, finding a compatible 7-Zip or RAR tool when needed, and imports it into Community. The AI prepares the files and archive; the app does not design the controls or overlay.

## Publish a community archive

1. Declare the `mod-x-community` topic in the archive manifest. The GitHub repository field is optional.
2. Include one `modx.json` inside the ZIP or RAR, preferably at its root. Declare `cheat_file`, `mod_file` or a `files` list relative to the manifest. Include all referenced files and their supporting folders.
3. Share the archive directly or through a release page. No Mod X pull request or account is needed.

```json
{
  "topic": "mod-x-community",
  "repository": "https://github.com/creator/example",
  "name": "Practice pack",
  "version": "1.0",
  "game": "Example Game",
  "game_version": "1.2.0",
  "author": "ExampleCreator",
  "files": [
    {"role": "cheat", "path": "bin/Practice.dll"},
    {"role": "mod", "path": "assets/practice.pak"},
    {"role": "support", "path": "config/settings.ini"}
  ],
  "description": "Practice options for offline play."
}
```

Compiled releases can contain a DLL, data, configuration and license files without a CT file or source code. Each file declaration takes a unique path, a role and an optional SHA-256 digest in `sha256`. Declare at least one cheat or mod. Other supporting files are preserved automatically. Keep the ZIP or RAR intact for import.

**Open Mod X controls** appears for an enabled Watch Dogs release when its manifest and DLL match the bundled version. The controls use the app’s own verified DLL. Other native packages need their own compatible loader. Enabling a Community package never executes imported code.

Use `*` for `game_version` only when every build is compatible. Optional `sha256` and `mod_sha256` values verify the declared cheat and mod files. Mod X validates the local topic declaration in the archive. The optional repository URL is only used for **View source**. Importing never queries or caches GitHub repository metadata. Neither the topic nor a self-declared checksum guarantees that a package is safe.

Single-volume, unencrypted archives may contain up to 256 entries, 64 MiB per file and 128 MiB of expanded files. Archive input is capped at 256 MiB. Paths must be relative and must not contain traversal components, links or reserved device names. Folder structure is preserved.

## Archive tools

Mod X checks the system for a RAR-capable 7-Zip or WinRAR/UnRAR, then checks its own cache. If none is usable, it downloads the architecture-specific [official 7-Zip 26.06 release](https://github.com/ip7z/7zip/releases/tag/26.06), checks the pinned SHA-256 digest and unpacks the CLI into `%LOCALAPPDATA%\ModX\tools` on Windows or `~/.local/share/ModX/tools` on Linux. It does not run the installer or request administrator access. The offline reader uses `zip` and `unrar-rs`.

## Development

Install dependencies, then run the native desktop window:

```text
npm install
npm run tauri dev
```

The development window uses built local assets and does not depend on a localhost server.

To build the local Windows `.msi` and stage it with the current debug app and creator CLI in the ignored `Release/` folder:

```text
npm run desktop:local
```

See `docs/PRODUCT.md` and `docs/CATALOG.md` for the product and community publishing architecture.

## Repository layout

- `src/` — React desktop interface.
- `src-tauri/` — Rust and Tauri 2 desktop application.
- `cloudflare/` — ModX catalogue API, GitHub-link validation, maintenance review, and database migrations. Production secrets are configured outside Git and are never committed.
- `website/` — public ModX publishing and community-table browser source. Vortex Prime hosts these pages and keeps the private account/session bridge in its own repository.
- `trainers/` — legacy development notes; official trainer definitions live in the per-game catalogue manifests.
- `catalogue/` — official per-game manifests, generated bundled catalogue, and catalogue validation tooling.
- `emulators/` — emulator JSON cheat catalogue format and contributed files.
- `external/` — ignored, read-only upstream reference clones used during development and never bundled.

Reference repositories used during implementation are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and are not bundled with production builds.

Website-published Cheat Engine tables remain in creator-owned public GitHub Releases. The website catalogue stores metadata and attribution; the desktop Community importer also accepts self-contained ZIP and RAR packages directly.
