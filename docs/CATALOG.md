# Trainer catalog contract

The Mod X catalog is data-driven so publishing a trainer does not require a desktop update. Games use a Mod X logical ID plus provider identifiers such as Steam App ID, Epic catalog item ID, GOG product ID, and Microsoft Store product ID.

## Core records

### Game

- Mod X game ID and display name
- Provider/store identifiers
- Executable aliases
- Current authoritative artwork provenance and cache metadata

### Trainer release

- Mod X release ID and game ID
- Package ID and immutable version
- Download URL, byte size, and SHA-256 digest
- Supported game and executable versions
- Feature definitions and default hotkeys
- Published, revoked, and superseded state

## Client flow

1. Detect installed games locally and normalize provider identities.
2. Match the Mod X game ID against trainer definitions.
3. Compare the installed version with the trainer's supported versions.
4. Download only an explicitly selected compatible package.
5. Verify size and SHA-256 before moving it into the active cache.
6. Retain the last verified catalog for offline use.

Artwork is not selected by contributors. The desktop resolves it from current storefront metadata using the installed game's provider identity.
