# Mod X CLI

The standalone `modx` CLI helps developers design Community package manifests and overlays for Mod X. It can run an MCP server over standard input and output, so a local AI client can read and make real, validated changes to a project. The CLI does not require the Mod X player app, its source repository, GitHub credentials, or a running Creator preview.

## Connect a local AI client

Use Node.js 20 or newer. Install the CLI dependencies once from this folder with `npm install`. Start the MCP server for a project folder:

```powershell
node .\modx-cli.mjs mcp serve D:\ModXProjects\ExamplePack
```

Add a local MCP server entry in the AI client's configuration. Use the absolute path to this folder's `modx-cli.mjs`:

```json
{
  "mcpServers": {
    "modx": {
      "command": "node",
      "args": [
        "D:\\path\\to\\ModX\\cli\\modx-cli.mjs",
        "mcp",
        "serve",
        "D:\\ModXProjects\\ExamplePack"
      ]
    }
  }
}
```

The MCP server uses the standard local stdio transport. It keeps an internal draft in the selected project, `import_assets` extracts archives or copies individual files into that draft, and `inspect_asset` shows a bounded text preview or binary header. The AI can call `get_design`, `get_design_spec`, `import_assets`, `inspect_asset`, `set_design`, `validate_design`, and `set_preview_settings`. A new project needs no `modx.json` before import. The MCP tools do not execute packages, publish releases, or access the Mod X player app.

The `set_design` tool applies the same manifest and layout validation as the CLI. It writes the selected project's internal draft atomically. The AI can change Community group names, controls, bindings, package metadata, and overlay appearance. It must not claim a cheat or mod was built unless the actual file exists. The CLI does not compile files.

## Creator visual preview

Open `ModX-Creator.exe` to see the blank Community preview. Drop a ZIP, RAR, 7z, TAR, or individual cheat and mod files into it, or give their local paths to your AI and have it call `import_assets`. The archive is extracted into Creator's working area with its folder structure preserved. The preview remains blank until the files exist and the AI has set the package details. The AI uses the copied MCP connection to inspect available files and edit the live internal draft; the preview uses Mod X's actual `CheatList` and `OverlayPanel` components. Press Save to create `modx.json` when the layout is right, or clear the design for another game. To resume a project, launch `ModX-Creator.exe --project D:\ModXProjects\ExamplePack`. The Creator does not install or launch the Mod X player app and does not need the AI to access Mod X source. A game overlay preview is a desktop preview and does not inject into a game or execute cheats.

Imported files begin as support files so Creator does not guess their purpose from extensions. Your AI must assign the actual cheat or mod roles and control types from the files and your description. For opaque binaries, it may need source material or your explanation of what the controls do.

## CLI commands

```text
modx mcp serve FOLDER
modx prompt FOLDER [--web]
modx init FOLDER --name NAME --game GAME --game-version VERSION --author AUTHOR --description TEXT
modx show FOLDER
modx set FOLDER FIELD VALUE
modx group FOLDER LABEL
modx control FOLDER GROUP KIND BINDING LABEL [--min N --max N --step N]
modx file FOLDER add ROLE PATH
modx overlay FOLDER --title TEXT --accent '#6633cc' --background '#10131c' --text '#ffffff' --row-height 40 [--width 372 --height 490 --anchor top-left --margin 20]
modx validate FOLDER [--draft]
modx seal FOLDER
modx publish FOLDER --repo OWNER/REPO --tag VERSION
```

`validate --draft` checks an unfinished design. Complete validation requires a declared cheat or mod file and the package's required fields; the file extension is unrestricted. `seal` reads the actual declared files and calculates their SHA-256 checksums, so those files must exist before sealing. `publish` uses the caller's GitHub authorization and is separate from MCP design tools.

Community releases contain `modx.json` and their declared files in a ZIP or RAR. These may include DLL, CT or other compatible cheat and mod files. The player app validates and imports the package, but does not execute arbitrary community code. Describe the real controls and their types to your AI; the CLI cannot infer a DLL's behavior from its bytes.
