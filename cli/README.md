# Mod X Creator

`ModX-Creator.exe` is the portable Windows creator companion. It opens directly to a large Mod X Community preview. Creators need neither the Mod X source nor Node.js. The executable is built locally with `npm run creator:exe` and staged in the ignored `Release/` folder.

Sign in to GitHub, then press **Copy AI handoff** and give the copied instructions to your AI. The executable automatically creates its own workspace in the user's application data; there is no folder or project setup screen. The handoff tells the AI where to edit `modx.json` and `creator.json`. `modx.json` contains the package and its Community/overlay appearance. `creator.json` contains the game's executable name and the creator's GitHub repository and release tag. Neither file contains GitHub credentials. The preview reloads those files when the AI changes them.

The main preview uses Mod X's visual shell and its actual `CheatList` component. The **Game overlay** tab and floating window use the actual `OverlayPanel` component. Once the AI specifies the game's `.exe`, the creator detects it running and shows the floating preview. This is an always-on-top desktop window for windowed or borderless games; it does not inject into the game or execute cheats. Exclusive fullscreen may cover it.

When the design looks right, have the AI build the real cheat DLL and declare it in `modx.json`. Once the package and preview are finished, press **Save design**. This validates the manifest and records the approved design. With the repository and tag in `creator.json`, press **Upload to GitHub**. The creator validates and hashes the declared files, creates a ZIP containing the manifest and compiled files, and publishes it to the creator's own GitHub Release. An editable `.CT` project is not included in that ZIP.

GitHub sign-in and upload use [GitHub CLI](https://cli.github.com/), which stores credentials outside the creator workspace. The AI can also run the machine-readable `modx` commands, including `modx publish FOLDER --repo OWNER/REPO --tag VERSION`. The user-facing design workflow does not require terminal commands.
