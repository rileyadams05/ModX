# ModX Cloudflare API

This Worker provides the ModX game catalogue, executable matching, immediate community cheat-table publishing to GitHub, and reactive moderation. Artwork is resolved by the desktop app from authoritative storefront metadata and cached locally.

## Storage

- D1 (`MODX_DB`): small metadata only—games, executable aliases, GitHub paths, checksums, moderation status, and audit records.
- GitHub (`rileyadams05/ModX`): the actual `.CT` files under `tables/`.
- GitHub (`rileyadams05/ModX`): emulator JSON cheat catalogs under `emulators/<game-id>/`. Contributors can submit pull requests directly; the Worker reads merged files from the repository and keeps those releases separate from PC `.CT` files.
- Worker secrets: `MODX_ADMIN_TOKEN`, `MODX_BRIDGE_TOKEN`, and a repository-scoped `GITHUB_TOKEN`.

## Public endpoints

- `GET https://modx.vortex-prime-emu.com/health`
- `GET https://modx.vortex-prime-emu.com/catalogue/version`
- `GET https://modx.vortex-prime-emu.com/catalogue`
- `GET https://modx.vortex-prime-emu.com/games?q=watch`
- `GET https://modx.vortex-prime-emu.com/tables?executable=WatchDogs.exe&platform=windows`
- `GET https://modx.vortex-prime-emu.com/tables/:id/download`
- `GET https://modx.vortex-prime-emu.com/emulators/:gameId`
- `GET https://modx.vortex-prime-emu.com/emulators/:id/download`

The official application catalogue is separate from community table publishing. Its revisioned manifests define stable game IDs, storefront identifiers, known executables, official support states, distribution compatibility, and official trainer/build definitions. The desktop app caches the validated document in its existing SQLite database and uses the bundled catalogue only as an offline fallback.

## Protected endpoints

Send `Authorization: Bearer <MODX_ADMIN_TOKEN>`.

- `POST /admin/games` with JSON containing `title` and an `executables` array.
- `POST /admin/tables` as multipart form data containing `gameId`, `version`, `supportedPlatforms` (JSON array), `executables` (JSON object keyed by platform), optional legacy `executableIds`, and `file` (`.CT`).
- `POST /admin/tables/:id/take-down` with `{ "reason": "..." }` performs the `Take down immediately` action, removes the GitHub file, and disables downloads.
- `POST /admin/games/:id/block` with `{ "reason": "..." }` blocks new uploads and hides existing tables for an online-only game.
- `DELETE /admin/games/:id/block` removes a game block without republishing old tables.
- `POST /admin/abuse/:privateAbuseKey/block` with `{ "reason": "..." }` blocks a repeat uploader without exposing their account identity publicly.

`POST /community/submit` is reserved for the authenticated Vortex Prime website Worker. It derives the game title from the locally selected executable and requires its filename/size/SHA-256 fingerprint, `serviceScope` (`single` or `multiple`), a JSON `services` array, `futureServiceSupport`, `maintenancePolicy` (`uploader` or `community`), and the offline/single-player declaration. Community-maintained submissions must also include a completed `README.md`; every template field is validated and the README is committed beside the table in GitHub. The selected game executable itself is never uploaded. The Worker runs automatic validation and publishes valid submissions immediately.

`GET /emulators/:gameId` reads valid JSON catalogs from `emulators/<gameId>/` in the configured GitHub branch and combines them with website-bridge submissions indexed in D1. Direct contributors add `emulators/<gameId>/<uuid>.json` by pull request; once merged, the Worker validates and indexes the file in D1 on lookup, then serves downloads from its repository path. Removing a merged file hides its indexed release on the next lookup. The JSON `game.id` must match the path and the ID Mod X shows for that manually added non-PC game. See [`../emulators/README.md`](../emulators/README.md) and [`../emulators/catalog.schema.json`](../emulators/catalog.schema.json) for the contribution format. This is a separate catalog from PC `.CT` releases.

`POST /community/emulators/submit` remains an optional upload helper for the authenticated Vortex Prime website Worker. It accepts an offline-only JSON cheat file plus the selected `gameId`; the ID must match `game.id` in the JSON. The desktop app looks up emulator cheats by the ID embedded in a manually added non-PC game file and downloads only a matching JSON release.

`POST /community/tables/:id/report` is also bridge-only. Supported reasons include `online_or_multiplayer_cheating` (shown to users as `Online or multiplayer cheating`). Reports are reactive moderation signals; they do not create a pre-publication approval queue.

The GitHub credential must only exist as a Worker secret. Do not place it in the desktop app, website source, or repository.
