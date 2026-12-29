# Mod X automatic updates

Mod X checks silently once at startup. It checks GitHub's official `releases/latest` API for the newest stable, non-draft release and compares its normalized tag with the installed package using semantic versions. A GitHub `404` is treated as "no public release yet," not a network failure. When a newer release exists, Tauri's official updater retrieves `latest.json`, verifies the updater artifact against the public key embedded in `tauri.conf.json`, and prompts the user to restart and install. Choosing Later discards the download until the next launch. On acceptance the Windows installer runs in passive mode. Platforms that return from installation use Tauri’s process plugin to relaunch. Development builds skip installation.

Local builds use `npm run desktop:local`. This builds the MSI without updater artifacts and stages the MSI, debug app, and creator CLI under the Git-ignored `Release/` folder. No local signing setup is needed.

Publishing is separate. A future `v*` tag runs `.github/workflows/release.yml`, which enables updater artifacts for that build and uses the signing secret already configured in the repository. Nothing in `Release/` is uploaded by the local build.
