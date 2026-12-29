# Mod X Creator CLI

Your AI designs the Community cheat list and overlay. This standalone, dependency-free Node.js CLI gives the AI the Mod X format, then validates what it makes. The player app extracts and imports the archive into Community, then displays its declared layout. The AI works in your creator project or a repository it can access; it does not need Mod X source files.

The `cli/` directory is self-contained and needs Node.js 20 or newer. Creators can copy it without the Mod X app source, or install a distributed copy with `npm install -g ./cli` and run the same commands as `modx`.

Start by asking the CLI for an AI prompt. Paste that prompt into the AI you choose, then tell it what game, cheats/mods and visual design you want. For a web AI, use `--web` and give it access to your project through a repository or attachment. The prompt includes the current manifest when available; it does not include a session token.

```text
node cli/modx-cli.mjs prompt my-pack
node cli/modx-cli.mjs prompt my-pack --web
```

The CLI helps your AI design the Community controls and overlay in `modx.json`. Review and revise the design with `modx validate FOLDER --draft`. When you are happy with it, ask your AI to implement and build the working Windows cheat DLL. The AI then creates a ZIP or RAR containing `modx.json`, that DLL, and any support files, preserving relative paths. The CLI checks the manifest; your AI builds the DLL and creates the archive.

For a cheat release, full validation requires a `.DLL` declared as `cheat_file` or a `files` entry with role `cheat`. Keep the editable `.CT` project outside the release archive. A simple release places `modx.json` and the DLL at the archive root, with optional `README.md` and `LICENSE`. A sealed manifest contains the DLL's SHA-256 checksum.

Import the archive in the game's **Community** section to preview its layout in Mod X. The app extracts the archive, finding a compatible 7-Zip or RAR tool when needed, and imports the package into Community. The app does not design the controls or overlay.

The commands below are optional direct editing tools. They are useful for correcting a manifest without writing JSON by hand; they are not a required design workflow.

```text
node cli/modx-cli.mjs init my-pack --name "My pack" --game "Example Game" --game-version "1.0" --author "Creator" --description "Offline options"
node cli/modx-cli.mjs group my-pack "Player"
node cli/modx-cli.mjs control my-pack "Player" toggle health "Infinite health"
node cli/modx-cli.mjs control my-pack "Player" apply bonus "Add bonus"
node cli/modx-cli.mjs overlay my-pack --title "My menu" --accent "#6633cc" --background "#10131c" --text "#ffffff" --row-height 40 --width 420 --height 540 --anchor top-right --margin 24
node cli/modx-cli.mjs validate my-pack --draft
# Once the design is approved, build bin/MyTrainer.dll.
node cli/modx-cli.mjs file my-pack add cheat bin/MyTrainer.dll
node cli/modx-cli.mjs file my-pack add support config/options.ini
node cli/modx-cli.mjs seal my-pack
node cli/modx-cli.mjs validate my-pack
# Have your AI create a ZIP or RAR with modx.json and the declared assets.
```

Use `node cli/modx-cli.mjs help` for commands. `set` changes manifest metadata; `show` prints the current manifest. Each control binding is a unique identifier supplied by your compiled project. `toggle`, `apply`, `slider` and `stepper` controls are supported. Numeric controls take `--min`, `--max` and `--step`. The overlay command changes its title, colors and row height. The manifest defines group order and labels in the player app and overlay. These settings are data only; they do not bind arbitrary community binaries to Mod X trainer commands.

`seal` hashes declared files with SHA-256 and rejects files outside the project. Put `modx.json` and every declared file in the release archive, retaining relative paths. The CLI does not create an archive or upload to GitHub. Share the ZIP or RAR yourself. Mod X checks the `mod-x-community` declaration inside the manifest when importing it. The optional overlay dimensions, corner and margin are constrained to remain visible within the game window.

The updated Mod X player app reads this manifest without creator access to its source. Its overlay is a desktop panel. Community packages can customize its listed groups, controls, title, colors, row height, dimensions and corner placement. Native execution of arbitrary community files and arbitrary overlay HTML are not part of this format.
