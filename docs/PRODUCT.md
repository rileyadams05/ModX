# Mod X product direction

Mod X is a free, community-run Windows trainer and mod library. It excludes subscriptions, usage timers, advertisements, rewards, and unrelated launcher features.

## Core experience

1. Mod X scans installed launcher manifests, registry records, and Windows packages at startup.
2. Installations from different storefronts are merged into one logical game identity.
3. Current artwork is resolved using the detected provider identity and authoritative storefront metadata.
4. Trainer definitions are matched by the logical Mod X game ID and verified game version.
5. Unsupported or incompatible games remain visible, but unsafe trainer controls stay unavailable.

## Game identity and artwork

Artwork lookup is deterministic and provider-aware. Steam uses the detected App ID and Valve's current library assets. GOG uses the detected product ID and current GOG product metadata. Xbox/Microsoft Store uses the Store ID and current Microsoft product metadata. Other providers retain previously cached authoritative artwork or use the local application icon and then a Mod X placeholder.

Artwork cache records include the provider, source ID, source URLs, retrieval time, ETag, and Last-Modified values. Cached artwork has a refresh TTL and can also be refreshed from the game page.

## Product boundaries

- Windows-first and focused on offline or single-player use.
- No anti-cheat bypasses, multiplayer cheating, DRM circumvention, or protected game content.
- No arbitrary unsigned trainer execution.
- No community artwork lookup or random alternate-cover selection.
- The desktop app is the discovery and trainer presentation surface; trainer packages remain separately versioned and integrity-checked.
