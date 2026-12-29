# Third-party notices

Mod X uses original integration code informed by the following open-source projects. The cloned repositories under `external/` are development references only and are excluded from production source control and application bundles.

## ZGameLib

- Source: https://github.com/TheHolyOneZ/ZGameLib
- Reference revision: `878c8bee4f697d62eab774a36bbd89d6fb6434d3`
- Copyright: Copyright (c) 2026 TheHolyOneZ
- License: MIT
- Adapted concepts/components: Steam registry and multi-library discovery, Steam ACF parsing, Epic item manifests, GOG and Ubisoft registry locations, executable filtering/scoring, resilient multi-provider scanning, local library persistence, public Steam SearchApps title lookup, and public GOG product artwork lookup. Mod X also uses GOG's public catalogue `coverVertical` field to avoid treating its horizontal `logo2x` image as a portrait.
- Full upstream MIT license text: `src-tauri/licenses/ZGameLib-LICENSE.txt`.

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to inclusion of the copyright and permission notice. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

## ZModManager

- Source: https://github.com/TheHolyOneZ/ZModManager
- Reference revision: `ed4709024defa9a65bcb78a8bc058c5e5b743431`
- Copyright: Copyright (c) 2026 TheHolyOneZ
- License: MIT
- Adapted concepts/components: per-game separation of mod state and detection of BepInEx/MelonLoader framework installations. No injection/bootstrap implementation is included in this milestone.

The same MIT notice above applies.

## LiftOff

- Source: https://github.com/PixelateWizard/LiftOff
- Reference revision: `78c0c3bc3c7035d5677e320dc10dc1b9f1674f6b`
- Copyright: Copyright (C) 2026 Taylor Denby
- License: GNU General Public License v3.0
- Reference-only study: Xbox/UWP package discovery behavior, Battle.net uninstall metadata, Microsoft Store product metadata/cache behavior, and live library refresh concepts.
- No LiftOff source code or UI assets are incorporated into Mod X. Mod X's provider implementations were written independently to avoid introducing GPL-covered copied code into this codebase.

The complete GPLv3 license is available from the upstream repository at https://github.com/PixelateWizard/LiftOff/blob/main/LICENSE.

## Artwork services

- Steam store artwork is requested by Steam App ID and cached locally. Steam names and artwork remain property of their respective owners.
- GOG artwork is resolved from the current GOG product metadata associated with the detected product ID.
- Xbox/Microsoft Store artwork is resolved from current Microsoft Store product metadata when a Store ID is available.
- Providers without an authoritative artwork endpoint use an existing authoritative cache, then a locally extracted application icon, then a Mod X placeholder. Community-submitted artwork services are not queried.

## LizardByte GameDB

- Source: https://github.com/LizardByte/GameDB
- Reference revision: `1f026e3da1aba9586cd613a595d098c41e89e79d`
- License: GNU Affero General Public License v3.0
- Historical research only: generated bucket and per-game JSON structure. GameDB is not a runtime support authority and its data is not queried by the current catalogue matcher.
- The complete AGPLv3 license is available from the upstream repository at https://github.com/LizardByte/GameDB/blob/master/LICENSE.

## Playnite and PlayniteExtensions

- Sources: https://github.com/JosefNemec/Playnite and https://github.com/JosefNemec/PlayniteExtensions
- Reference revisions: Playnite `6fbebc4e3183a67f85a30d9248312fee73bb0eee`; PlayniteExtensions `809eab47a2b3be92fad1017c6f4d92cfd7f421c6`
- Copyright: Copyright (c) 2020 Josef Nemec
- License: MIT
- Reference-only study: separation of library importers, logical game records, on-demand metadata providers, persistence, and filtering. No Playnite source code or UI is incorporated into Mod X.

The MIT license text reproduced in the ZGameLib section applies to these Playnite repositories as well.

## OpenForge

- Source: https://github.com/satyajiit/openforge-aio
- Reference revision: `ecace7d870a19a41f8fa12a77277304b2a3cda02`
- Copyright: Copyright (c) 2026 OpenForge contributors
- License: MIT
- Adapted concepts: validated per-game manifests, stable registry IDs, engine/backend declarations, known process names, and supported-build lists. Mod X uses an independently written JSON schema and matcher; no OpenForge trainer runtime or UI is incorporated.

The MIT license text reproduced in the ZGameLib section applies.

## Game Trainer Manager

- Source: https://github.com/Karasukaigan/game-trainer-manager
- Reference revision: `81344c06da54761ffcb7f830db377e5596698e03`
- License: GNU General Public License v3.0
- Reference-only study: periodically refreshed central catalogue data, local cached lookup, and offline fallback behavior. No source code, trainer binaries, downloader, or UI is incorporated.

The complete GPLv3 license is available from the upstream repository at https://github.com/Karasukaigan/game-trainer-manager/blob/main/LICENSE.

## 626 Game Manifest

- Source: https://github.com/estevanhernandez-stack-ed/626-game-manifest
- Reference revision: `69d09cc8d9b4ebbc9b9cc236ea380fed96fe7ae1`
- Copyright: Copyright (c) 2026 Estevan Hernandez / 626 Labs
- Software/schema license: MIT; manifest facts are CC0 1.0
- Adapted concepts: generated machine-readable catalogue, stable schema version, revisioned remote feed, curated overrides, validation before cache replacement, and the rule that absent data means unknown rather than unsupported. No upstream manifest records were copied into the Mod X catalogue.

The MIT license text reproduced in the ZGameLib section applies. The upstream data dedication is documented at https://github.com/estevanhernandez-stack-ed/626-game-manifest/blob/main/DATA-LICENSE.md.

## Archive readers

Mod X uses unrar-rs for offline RAR reading. The bundled license and UnRAR restriction are in [src-tauri/licenses/unrar-rs.txt](src-tauri/licenses/unrar-rs.txt). Other archive components include zip, tar, sevenz-rust2 and lzma-rust2. When needed, Mod X retrieves standalone tools from the [official 7-Zip release](https://github.com/ip7z/7zip/releases/tag/26.06).
