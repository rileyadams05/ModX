# Mod X Creator

`ModX-Creator.exe` is the portable Windows creator companion. It opens directly to a large Mod X Community preview. Creators need neither the Mod X source nor Node.js. The executable is built locally with `npm run creator:exe` and staged in the ignored `Release/` folder.

Press **Copy AI connection** and give the copied JSON to a local AI client that supports MCP Streamable HTTP. It contains a temporary localhost URL and access header, not a design prompt. While Creator is open, the AI can call `get_preview`, `set_design`, and `set_preview_settings` to control the live preview. Tell the AI what to build in your own words. To revise an existing project, give the AI its repository URL or local path; it can read that project through its own access and send the updated `modx.json` to Creator. The app does not access GitHub or require its source repository.

**Clear design** resets Creator's live `modx.json` and preview settings for another game after a confirmation. A JSON file you already saved elsewhere is unaffected. The MCP connection lasts only while Creator is running; copy it again after restarting. It binds to `127.0.0.1` and requires the copied bearer header. Do not post the connection JSON publicly. A cloud AI without access to your computer's localhost cannot use this live connection; you can give it the saved `modx.json` instead.

The main preview uses Mod X's visual shell and its actual `CheatList` component. The **Game overlay** tab and floating window use the actual `OverlayPanel` component. Once the AI specifies the game's `.exe`, the creator detects it running and shows the floating preview. This is an always-on-top desktop window for windowed or borderless games; it does not inject into the game or execute cheats. Exclusive fullscreen may cover it.

When the preview looks right, press **Save modx.json**. Choose where to save the actual manifest containing the layout, groups, controls, and overlay settings. Give that file to your AI. Your AI builds the real cheat DLL, packages the manifest and compiled files into a ZIP or RAR, and uploads the release through its own authorized GitHub access. An editable `.CT` project stays outside the release archive.

Creator has no GitHub sign-in or upload controls. The AI can use the machine-readable `modx` commands, including `modx publish FOLDER --repo OWNER/REPO --tag VERSION`, if it chooses that workflow and has its own GitHub authorization. You can also publish the saved files yourself.
