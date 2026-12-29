import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen } from "electron";
import { readFile, writeFile, mkdir, rm, unlink } from "node:fs/promises";
import { watch } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { validate } from "../cli/modx-cli.mjs";
import { handleMcpRequest } from "./mcp-server.mjs";
import { importAssets, inspectAsset, assetStatus } from "../cli/import-assets.mjs";

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
app.setName("Mod X Creator");
let folder;
let watcher;
let window;
let floating;
let dismissed = false;
let bridge;
const bridgeToken = randomBytes(32).toString("hex");
const manifestPath = () => {
  if (!folder) throw Error("Creator workspace is still loading.");
  return join(folder, ".creator-draft");
};
const settingsPath = () => join(folder, "creator.json");
const clearedPath = () => join(folder, ".creator-cleared");
const blankManifest = () => ({ name:"", game:"", game_version:"", author:"", description:"", topic:"mod-x-community", layout:{bindings:[],groups:[]} });
const blankSettings = () => ({ game_executable:"", repository:"", tag:"" });
const readDraft = async () => {
  try { return JSON.parse(await readFile(manifestPath(), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return blankManifest();
};
const readSettings = async () => {
  try { return JSON.parse(await readFile(settingsPath(), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return blankSettings();
};
const send = async () => {
  try { const manifest = await readDraft(); const data = { folder, manifest, assets:await assetStatus(folder, manifest), settings: await readSettings() }; window?.webContents.send("project", data); floating?.webContents.send("project", data); }
  catch (error) { window?.webContents.send("project", { folder, error: String(error) }); }
};
const select = async (path, defaultWorkspace = false) => {
  folder = resolve(path);
  await mkdir(folder, { recursive: true });
  try { await readFile(manifestPath()); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    let cleared = false;
    try { await readFile(clearedPath()); cleared = true; }
    catch (markerError) { if (markerError.code !== "ENOENT") throw markerError; }
    if (!cleared) {
    try {
      const old = JSON.parse(await readFile(join(folder, "modx.json"), "utf8"));
      if (defaultWorkspace && !old.name && !old.game && !old.files?.length && !old.cheat_file && !old.mod_file) await unlink(join(folder, "modx.json"));
      else await writeFile(manifestPath(), JSON.stringify(old, null, 2) + "\n");
    } catch (oldError) { if (oldError.code !== "ENOENT") throw oldError; }
    }
  }
  watcher?.close();
  watcher = watch(folder, { persistent: false }, (_event, name) => { if (name === ".creator-draft" || name === "creator.json") void send(); });
  await send();
};
const run = (file, args, timeout = 30000) => exec(file, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 });
const bridgeResponse = (res, status, value) => { res.writeHead(status, { "Content-Type":"application/json", "Cache-Control":"no-store" }); res.end(JSON.stringify(value)); };
const bridgeBody = async req => {
  let body = "";
  for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 131072) throw Error("Request exceeds 128 KiB"); }
  return JSON.parse(body);
};
const startBridge = async () => {
  bridge = createServer(async (req, res) => {
    const host = `127.0.0.1:${bridge.address().port}`;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) return bridgeResponse(res, 403, { error:"Invalid local origin" });
    if (req.headers.authorization !== `Bearer ${bridgeToken}`) return bridgeResponse(res, 401, { error:"Unauthorized" });
    try {
      if (req.url !== "/mcp" || req.method !== "POST") return bridgeResponse(res, 404, { error:"Unknown operation" });
      const body = await bridgeBody(req);
      await handleMcpRequest(req, res, body, {
        read: async () => { const manifest=await readDraft(); return { project:folder, manifest, assets:await assetStatus(folder, manifest), settings:await readSettings() }; },
        writeDesign: async manifest => { validate(manifest, false); const data = JSON.stringify(manifest, null, 2) + "\n"; if (Buffer.byteLength(data) > 65536) throw Error("Design exceeds 64 KiB"); await writeFile(manifestPath(), data); await rm(clearedPath(), { force:true }); await send(); return { ok:true }; },
        writeSettings: async value => { const settings = { ...await readSettings(), ...value }; await writeFile(settingsPath(), JSON.stringify(settings, null, 2) + "\n"); await send(); return { ok:true }; },
        importAssets: async paths => { const result = await importAssets(folder, paths, { manifestName:".creator-draft", extractArchives:true }); await rm(clearedPath(), { force:true }); await send(); return result; },
        inspectAsset: path => inspectAsset(folder, path, { manifestName:".creator-draft" })
      });
    } catch (error) { if (!res.headersSent) return bridgeResponse(res, 400, { error:String(error.message || error) }); res.end(); }
  });
  await new Promise((resolve, reject) => { bridge.once("error", reject); bridge.listen(0, "127.0.0.1", resolve); });
};

app.whenReady().then(async () => {
  await startBridge();
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({ width: 1520, height: 960, minWidth: 1050, minHeight: 700, title: "Mod X Creator",
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.loadFile(join(here, "dist/index.html"));
  const projectArg = process.argv.indexOf("--project");
  const workspace = projectArg >= 0 && process.argv[projectArg + 1] ? process.argv[projectArg + 1] : join(app.getPath("userData"), "workspace");
  window.webContents.once("did-finish-load", () => void select(workspace, projectArg < 0));
  ipcMain.handle("load", async () => { if (folder) await send(); });
  ipcMain.handle("import-files", async (_event, paths) => {
    const result = await importAssets(folder, paths, { manifestName:".creator-draft", extractArchives:true });
    await rm(clearedPath(), { force:true });
    await send();
    return `Added ${result.imported.length} file${result.imported.length === 1 ? "" : "s"} to the Creator preview. Your AI can now set their controls.`;
  });
  ipcMain.handle("save", async () => {
    const manifest = await readDraft();
    validate(manifest, true);
    if ((await assetStatus(folder, manifest)).missing.length) throw Error("Add all declared files before saving modx.json.");
    const result = await dialog.showSaveDialog(window, { title: "Save Mod X layout", defaultPath: join(app.getPath("downloads"), "modx.json"), filters: [{ name: "Mod X manifest", extensions: ["json"] }] });
    if (result.canceled || !result.filePath) return "Save cancelled.";
    await writeFile(result.filePath, JSON.stringify(manifest, null, 2) + "\n");
    return `Saved ${result.filePath}. Give this modx.json to your AI for the release.`;
  });
  ipcMain.handle("handoff", async () => {
    if (!folder) throw Error("Creator workspace is still loading.");
    const handoff = { type:"mcp", transport:"streamable-http", url:`http://127.0.0.1:${bridge.address().port}/mcp`, headers:{ Authorization:`Bearer ${bridgeToken}` }, tools:["get_preview","import_assets","inspect_asset","set_design","set_preview_settings"] };
    clipboard.writeText(JSON.stringify(handoff, null, 2));
    return "AI connection copied. Give it to a local AI agent while Creator is open.";
  });
  ipcMain.handle("clear", async () => {
    const { response } = await dialog.showMessageBox(window, { type:"warning", buttons:["Cancel", "Clear design"], defaultId:0, cancelId:0, title:"Clear Creator design", message:"Clear the current Creator design for another game?", detail:"This resets Creator's internal draft and imported files. A modx.json you saved elsewhere stays untouched." });
    if (response !== 1) return "Clear cancelled.";
    floating?.close(); floating = undefined; dismissed = false;
    await rm(manifestPath(), { force:true });
    await rm(settingsPath(), { force:true });
    await writeFile(clearedPath(), "cleared\n");
    const assets = resolve(folder, "assets");
    if (!assets.toLowerCase().startsWith((resolve(folder) + "\\").toLowerCase())) throw Error("Invalid Creator assets folder.");
    await rm(assets, { recursive:true, force:true });
    await send();
    return "Creator cleared and ready for another game. Copy AI connection to begin.";
  });
  ipcMain.handle("running-game", async (_event, executable) => {
    if (!/^[\w .()-]{1,120}\.exe$/i.test(executable || "")) return false;
    const { stdout } = await run("tasklist", ["/FI", `IMAGENAME eq ${executable}`, "/FO", "CSV", "/NH"]);
    const found = stdout.toLowerCase().includes(`"${executable.toLowerCase()}"`);
    if (!found) { dismissed = false; floating?.close(); floating = undefined; }
    else if (!floating && !dismissed && folder) {
      let overlay;
      try { overlay = (await readDraft()).overlay; } catch {}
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
app.on("before-quit", () => { watcher?.close(); bridge?.close(); });
