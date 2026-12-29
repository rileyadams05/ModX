# Mod X Creator

`ModX-Creator.exe` is the creator companion for Mod X. It is a Windows executable; creators do not need the Mod X source or Node.js. Build it locally with `npm run creator:exe`. The resulting portable executable is staged in the ignored `Release/` folder.

Open or create a creator folder. The app displays Community controls using Mod X's own `CheatList` component and the in-game menu using Mod X's `OverlayPanel` component. Both read the same `modx.json` that the player app imports. The creator app watches that file, so changes made by your AI appear in the preview. Save writes the design file after checking its format. There are no control presets. The AI decides groups, labels, bindings, colors and layout from your instructions.

**AI connection:** Press **Save AI prompt**. Give your AI `MODX_AI_PROMPT.md` and `modx.json` from the creator folder, then describe the game, cheat/mod behaviour and desired appearance. The prompt contains the format and current design, but no GitHub credentials. Your AI edits `modx.json`, builds a real DLL for cheats, and declares its files. The executable validates and seals the package before publishing.

**Overlay preview:** Enter the running game's executable name, such as `Game.exe`. When that process starts, the creator shows the same overlay panel as a floating, always-on-top desktop window. It previews layout and does not execute cheats. Windowed and borderless games can display this floating window; exclusive fullscreen games may cover it. Closing the preview keeps it dismissed until the game exits.

**GitHub:** Install [GitHub CLI](https://cli.github.com/) on the creator machine. **Sign in with GitHub** starts its browser sign-in flow and displays the one-time code in the creator window. GitHub CLI stores the credential; Mod X Creator does not copy it into the project or AI prompt. Enter an existing `owner/repository` and release tag, then press **Publish release** after the AI has built the files. The executable validates and hashes them, creates a ZIP with `modx.json` and only the declared files, and publishes that ZIP to a GitHub Release in that repository. The editable `.CT` project stays outside the archive. Reopen the same folder later to revise and publish a new tag.

The `modx` terminal commands remain available as a machine-readable connector for AI agents, including `modx publish FOLDER --repo OWNER/REPO --tag VERSION`. They are optional; the executable is the creator-facing tool.
