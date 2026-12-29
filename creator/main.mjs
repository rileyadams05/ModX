import { app, BrowserWindow, dialog, ipcMain, shell, screen } from "electron";
import { readFile, writeFile, stat } from "node:fs/promises";
import { watch } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { validate, aiPrompt } from "../cli/modx-cli.mjs";
import { publish } from "../cli/publish.mjs";

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
let folder;
let watcher;
let window;
let floating;
let dismissed = false;
const manifestPath = () => {
  if (!folder) throw Error("Open a creator folder first.");
  return join(folder, "modx.json");
};
const send = async () => {
  try { const data = { folder, manifest: JSON.parse(await readFile(manifestPath(), "utf8")) }; window?.webContents.send("project", data); floating?.webContents.send("project", data); }
  catch (error) { window?.webContents.send("project", { folder, error: String(error) }); }
};
const select = async path => {
  folder = resolve(path);
  watcher?.close();
  watcher = watch(folder, { persistent: false }, (_event, name) => { if (name === "modx.json") void send(); });
  await send();
};
const run = (file, args, timeout = 30000) => exec(file, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 });

app.whenReady().then(() => {
  window = new BrowserWindow({ width: 1320, height: 850, minWidth: 1000, minHeight: 650, title: "Mod X Creator",
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.loadFile(join(here, "dist/index.html"));
  const projectArg = process.argv.indexOf("--project");
  if (projectArg >= 0 && process.argv[projectArg + 1]) window.webContents.once("did-finish-load", () => void select(process.argv[projectArg + 1]));
  window.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://github.com/")) void shell.openExternal(url); return { action: "deny" }; });
  ipcMain.handle("open", async () => {
    const result = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
    if (!result.canceled) await select(result.filePaths[0]);
  });
  ipcMain.handle("new", async () => {
    const result = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
    if (result.canceled) return;
    const path = join(result.filePaths[0], "modx.json");
    try { await stat(path); throw Error("That folder already contains modx.json. Use Open creator folder."); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    await writeFile(path, JSON.stringify({ name:"", game:"", game_version:"", author:"", description:"", topic:"mod-x-community", layout:{bindings:[],groups:[]} }, null, 2) + "\n");
    await select(result.filePaths[0]);
  });
  ipcMain.handle("load", async () => { if (folder) await send(); });
  ipcMain.handle("save", async (_event, manifest) => {
    validate(manifest, false);
    const bytes = JSON.stringify(manifest, null, 2) + "\n";
    if (Buffer.byteLength(bytes) > 65536) throw Error("modx.json exceeds 64 KiB.");
    await writeFile(manifestPath(), bytes);
    await send();
    return manifestPath();
  });
  ipcMain.handle("prompt", async () => {
    const path = join(folder, "MODX_AI_PROMPT.md");
    let existing = "";
    try { existing = await readFile(manifestPath(), "utf8"); } catch {}
    const prompt = aiPrompt(folder, true, existing)
      .replace("To preview in Mod X, package modx.json and the declared built files in a ZIP or RAR, then import it in that game's Community section.", "The Mod X Creator executable previews this file immediately using the player app's Community and overlay renderers. Save it there after each design revision.")
      .replace("When I approve the result, seal checksums with modx seal FOLDER and prepare the final release archive.", "When I approve the design, build the working DLL and declare it in modx.json. The creator executable validates, seals, packages and publishes the ZIP through my GitHub login when I press Publish release.");
    await writeFile(path, prompt);
    return path;
  });
  ipcMain.handle("github-status", async () => {
    try { const { stdout } = await run("gh", ["api", "user", "--jq", ".login"]); return `Signed in as ${stdout.trim()}`; }
    catch { return "GitHub CLI is missing or you are signed out. Install GitHub CLI, then use Sign in."; }
  });
  ipcMain.handle("github-login", async () => {
    // GitHub CLI owns the browser device flow and stores credentials outside this project.
    try { await run("gh", ["auth", "status"]); return "Already signed in to GitHub."; } catch {}
    return new Promise((done, fail) => {
      const child = spawn("gh", ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      let output = "";
      const progress = chunk => { output += chunk.toString(); window?.webContents.send("github-progress", output.slice(-4000)); if (/Press Enter to open/i.test(output)) child.stdin.write("\n"); };
      child.stdout.on("data", progress); child.stderr.on("data", progress);
      child.on("error", error => fail(Error("Install GitHub CLI to sign in: " + error.message)));
      child.on("close", code => code === 0 ? done("Signed in to GitHub.") : fail(Error("GitHub sign-in did not finish. " + output.slice(-1000))));
    });
  });
  ipcMain.handle("running-game", async (_event, executable) => {
    if (!/^[\w .()-]{1,120}\.exe$/i.test(executable || "")) return false;
    const { stdout } = await run("tasklist", ["/FI", `IMAGENAME eq ${executable}`, "/FO", "CSV", "/NH"]);
    const found = stdout.toLowerCase().includes(`"${executable.toLowerCase()}"`);
    if (!found) { dismissed = false; floating?.close(); floating = undefined; }
    else if (!floating && !dismissed && folder) {
      let overlay;
      try { overlay = JSON.parse(await readFile(manifestPath(), "utf8")).overlay; } catch {}
      const width = overlay?.width || 372, height = overlay?.height || 490;
      const { workArea } = screen.getPrimaryDisplay();
      floating = new BrowserWindow({ width, height, x: workArea.x + workArea.width - width - 20, y: workArea.y + 20,
        transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: true,
        webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
      floating.loadFile(join(here, "dist/index.html"), { query: { floating: "1", executable } });
      floating.webContents.once("did-finish-load", () => void send());
      floating.on("closed", () => { floating = undefined; });
    }
    return found;
  });
  ipcMain.handle("floating-close", () => { dismissed = true; floating?.close(); floating = undefined; });
  ipcMain.handle("stop-preview", () => { floating?.close(); floating = undefined; dismissed = false; });
  ipcMain.handle("publish", (_event, { repo, tag }) => publish(folder, repo, tag));
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => watcher?.close());
