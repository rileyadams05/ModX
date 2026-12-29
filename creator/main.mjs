import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen } from "electron";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { watch } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { validate, aiPrompt } from "../cli/modx-cli.mjs";

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
app.setName("Mod X Creator");
let folder;
let watcher;
let window;
let floating;
let dismissed = false;
const manifestPath = () => {
  if (!folder) throw Error("Creator workspace is still loading.");
  return join(folder, "modx.json");
};
const settingsPath = () => join(folder, "creator.json");
const send = async () => {
  try { const data = { folder, manifest: JSON.parse(await readFile(manifestPath(), "utf8")), settings: JSON.parse(await readFile(settingsPath(), "utf8")) }; window?.webContents.send("project", data); floating?.webContents.send("project", data); }
  catch (error) { window?.webContents.send("project", { folder, error: String(error) }); }
};
const select = async path => {
  folder = resolve(path);
  await mkdir(folder, { recursive: true });
  try { await readFile(manifestPath()); } catch (error) { if (error.code !== "ENOENT") throw error; await writeFile(manifestPath(), JSON.stringify({ name:"", game:"", game_version:"", author:"", description:"", topic:"mod-x-community", layout:{bindings:[],groups:[]} }, null, 2) + "\n"); }
  try { await readFile(settingsPath()); } catch (error) { if (error.code !== "ENOENT") throw error; await writeFile(settingsPath(), JSON.stringify({ game_executable:"", repository:"", tag:"" }, null, 2) + "\n"); }
  watcher?.close();
  watcher = watch(folder, { persistent: false }, (_event, name) => { if (name === "modx.json" || name === "creator.json") void send(); });
  await send();
};
const run = (file, args, timeout = 30000) => exec(file, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 });
const handoffText = async approved => {
  const manifest = await readFile(manifestPath(), "utf8");
  const settings = await readFile(settingsPath(), "utf8");
  const prompt = aiPrompt(folder, true, manifest)
    .replace("To preview in Mod X, package modx.json and the declared built files in a ZIP or RAR, then import it in that game's Community section.", "The Mod X Creator executable previews changes to modx.json using the player app's Community and overlay renderers.")
    .replace("When I approve the result, seal checksums with modx seal FOLDER and prepare the final release archive.", "After I approve the design, build the real DLL, declare it in modx.json, seal checksums and create the release ZIP. Upload the finished release to my own GitHub repository using my authorized AI workflow. The Creator app does not upload anything.");
  return `Mod X Creator ${approved ? "approved design" : "AI handoff"}\n\nWorkspace: ${folder}\n\n${approved ? "I approved the design below. Build the working DLL and support files, package them with modx.json in a ZIP or RAR, and upload through my AI to my GitHub repository. Keep editable .CT files outside the release archive.\n\n" : "Design the Community page and game overlay from my instructions. Edit modx.json and creator.json in the workspace; the preview updates automatically.\n\n"}No Mod X source is needed. The Creator only previews and saves the design. GitHub credentials must stay out of project files and this handoff.\n\nCreator settings (not credentials):\n\`\`\`json\n${settings.trim()}\n\`\`\`\n\n${prompt}\n`;
};

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({ width: 1520, height: 960, minWidth: 1050, minHeight: 700, title: "Mod X Creator",
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.loadFile(join(here, "dist/index.html"));
  const projectArg = process.argv.indexOf("--project");
  const workspace = projectArg >= 0 && process.argv[projectArg + 1] ? process.argv[projectArg + 1] : join(app.getPath("userData"), "workspace");
  window.webContents.once("did-finish-load", () => void select(workspace));
  ipcMain.handle("load", async () => { if (folder) await send(); });
  ipcMain.handle("save", async () => {
    const manifest = JSON.parse(await readFile(manifestPath(), "utf8"));
    validate(manifest, false);
    const result = await dialog.showSaveDialog(window, { title: "Save design for your AI", defaultPath: join(app.getPath("downloads"), "ModX-design-handoff.md"), filters: [{ name: "Markdown", extensions: ["md"] }] });
    if (result.canceled || !result.filePath) return "Save cancelled.";
    await writeFile(result.filePath, await handoffText(true));
    return `Design saved to ${result.filePath}. Give this file to your AI to build and upload the release.`;
  });
  ipcMain.handle("handoff", async () => {
    const handoff = await handoffText(false);
    await writeFile(join(folder, "MODX_AI_PROMPT.md"), handoff);
    clipboard.writeText(handoff);
    return `AI handoff copied. Workspace: ${folder}`;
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
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => watcher?.close());
