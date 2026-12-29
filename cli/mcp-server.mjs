import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { registerDesignTools } from "./mcp-tools.mjs";
import { validate } from "./modx-cli.mjs";
import { importAssets, inspectAsset, assetStatus } from "./import-assets.mjs";

const blankSettings = () => ({ game_executable:"", repository:"", tag:"" });
const validSettings = settings => {
  if (typeof settings.game_executable !== "string" || settings.game_executable.length > 120 ||
      (settings.game_executable && !/^[\w .()-]+\.exe$/i.test(settings.game_executable))) {
    throw Error("game_executable must be a Windows executable filename or an empty string.");
  }
  if (typeof settings.repository !== "string" || settings.repository.length > 200 ||
      (settings.repository && !/^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/?$/.test(settings.repository))) {
    throw Error("repository must be a GitHub repository URL or an empty string.");
  }
  if (typeof settings.tag !== "string" || settings.tag.length > 80 || /[\x00-\x1f\x7f]/.test(settings.tag)) {
    throw Error("tag must be plain text up to 80 characters.");
  }
  return settings;
};

export async function serveMcp(projectFolder) {
  await mkdir(projectFolder, { recursive:true });
  const folder = await realpath(projectFolder);
  const manifestPath = join(folder,"modx.json");
  const draftPath = join(folder,".creator-draft");
  const settingsPath = join(folder,"creator.json");
  const server = new McpServer({ name:"modx-cli", version:"1.0.0" });
  const blankManifest = () => ({ name:"", game:"", game_version:"", author:"", description:"", topic:"mod-x-community", layout:{ bindings:[], groups:[] } });
  const readDesign = async () => {
    for (const path of [draftPath,manifestPath]) {
      try { return JSON.parse(await readFile(path,"utf8")); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return blankManifest();
  };
  const stageLegacy = async () => {
    try { await readFile(draftPath); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      try { await writeFile(draftPath,await readFile(manifestPath)); }
      catch (oldError) { if (oldError.code !== "ENOENT") throw oldError; }
    }
  };
  const actions = {
    read:async () => {
      const manifest=await readDesign();
      let settings=blankSettings();
      try { settings={ ...settings, ...JSON.parse(await readFile(settingsPath,"utf8")) }; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      return { project:folder, manifest, assets:await assetStatus(folder,manifest), settings };
    },
    writeDesign:async manifest => {
      validate(manifest,false);
      const data=JSON.stringify(manifest,null,2)+"\n";
      if (Buffer.byteLength(data)>65536) throw Error("modx.json exceeds 64 KiB.");
      const temp=join(folder,`.modx.json.tmp-${process.pid}-${Date.now()}`);
      await writeFile(temp,data,{flag:"wx"});
      const { rename } = await import("node:fs/promises");
      await rename(temp,draftPath);
      return { ok:true, file:".creator-draft" };
    },
    validate:async draft => {
      const manifest=await readDesign();
      if (Buffer.byteLength(JSON.stringify(manifest))>65536) throw Error("Design exceeds 64 KiB.");
      validate(manifest,!draft);
      return { valid:true, type:draft?"draft":"complete package", file:".creator-draft" };
    },
    writeSettings:async update => {
      let current=blankSettings();
      try { current={ ...current, ...JSON.parse(await readFile(settingsPath,"utf8")) }; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      const settings=validSettings({ ...current, ...update });
      await writeFile(settingsPath,JSON.stringify(settings,null,2)+"\n");
      return { ok:true, file:"creator.json" };
    },
    importAssets:async paths => { await stageLegacy(); return importAssets(folder, paths, { manifestName:".creator-draft" }); },
    inspectAsset:async path => { await stageLegacy(); return inspectAsset(folder, path, { manifestName:".creator-draft" }); },
  };
  registerDesignTools(server,actions);
  const transport=new StdioServerTransport();
  await server.connect(transport);
}
