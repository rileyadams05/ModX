# Mod X Creator

`ModX-Creator.exe` is the portable Windows creator companion. It opens directly to a large Mod X Community preview. Creators need neither the Mod X source nor Node.js. The executable is built locally with `npm run creator:exe` and staged in the ignored `Release/` folder.

Press **Copy AI handoff** and give the copied instructions to your AI. The executable automatically creates its own workspace in the user's application data; there is no folder or project setup screen. The handoff tells the AI where to edit `modx.json` and `creator.json`. `modx.json` contains the package and its Community/overlay appearance. `creator.json` contains the game's executable name and optional repository details. Neither file contains GitHub credentials. The preview reloads those files when the AI changes them.

The main preview uses Mod X's visual shell and its actual `CheatList` component. The **Game overlay** tab and floating window use the actual `OverlayPanel` component. Once the AI specifies the game's `.exe`, the creator detects it running and shows the floating preview. This is an always-on-top desktop window for windowed or borderless games; it does not inject into the game or execute cheats. Exclusive fullscreen may cover it.

When the preview looks right, press **Save design for AI**. Choose where to save the Markdown handoff file and give that file to your AI. It contains the approved design, creator settings, and package instructions. Your AI builds the real cheat DLL, packages the manifest and compiled files into a ZIP or RAR, and uploads the release through its own authorized GitHub access. An editable `.CT` project stays outside the release archive.

Creator has no GitHub sign-in or upload controls. An AI with local access can use the machine-readable `modx` commands, including `modx publish FOLDER --repo OWNER/REPO --tag VERSION`, if it chooses that workflow and has its own GitHub authorization.
