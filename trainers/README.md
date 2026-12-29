# Mod X trainer definitions

Official trainer definitions now belong to each game's central catalogue manifest under `catalogue/games/<game-id>/manifest.json`. That manifest is the authoritative link between game identity, support state, compatible stores/builds, and trainer features.

This directory is retained only for legacy development data. The desktop runtime does not load loose definitions from this folder or `%LOCALAPPDATA%\ModX\Trainers`.

Downloaded trainer packages must declare a SHA-256 digest before a future package installer executes them. Community tables remain separate from official Mod X catalogue support.
