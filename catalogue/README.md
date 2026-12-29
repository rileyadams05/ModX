# Mod X official catalogue

Each directory under `games/` contains one authoritative Mod X game manifest. Detection only reports installed software; these manifests define stable identity, official support state, distribution compatibility, and trainer/build definitions.

Run `node scripts/build-catalogue.mjs` after editing manifests. The generator validates unique IDs and storefront identifiers, then writes the bundled fallback `catalogue.json`. The Cloudflare catalogue endpoint publishes the same schema for desktop updates without an application rebuild.

Community table publishing is separate. A community table may reference a stable `gameId`, but it does not change official support state.
