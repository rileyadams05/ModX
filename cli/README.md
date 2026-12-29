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

The MCP server uses the standard local stdio transport. It only reads or writes `modx.json` and the optional `creator.json` preview settings in the selected project. It does not run shell commands, execute packages, publish releases, or access the Mod X player app. The AI can call `get_design`, `get_design_spec`, `set_design`, `validate_design`, and `set_preview_settings`.

The `set_design` tool applies the same manifest and layout validation as the CLI. It writes the selected project's actual `modx.json` atomically. The AI can change Community group names, controls, bindings, package metadata, and overlay appearance. It must not claim a cheat or mod was built unless the actual compiled file exists. The CLI never compiles a DLL.

## Optional visual preview

The separate `ModX-Creator.exe` companion can preview a project using Mod X's actual `CheatList` and `OverlayPanel` components. It is optional. It does not install or launch the Mod X player app and does not need the AI to access Mod X source. Launch `ModX-Creator.exe --project D:\ModXProjects\ExamplePack` to preview the same folder used by `modx mcp serve`; CLI or AI changes then appear in the preview. A game overlay preview is a desktop preview and does not inject into a game or execute cheats.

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

`validate --draft` checks an unfinished design. Complete validation requires a declared `.dll` path for a cheat package and the package's required fields. `seal` reads the actual declared files and calculates their SHA-256 checksums, so those files must exist before sealing. `publish` uses the caller's GitHub authorization and is separate from MCP design tools.

Community releases contain `modx.json` and their declared compiled files in a ZIP or RAR. Keep editable Cheat Engine `.CT` projects outside release archives. The player app validates and imports the package, but does not execute arbitrary community code.
