import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { registerDesignTools } from "./mcp-tools.mjs";
import { validate } from "./modx-cli.mjs";
import { importAssets, inspectAsset } from "./import-assets.mjs";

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
  const settingsPath = join(folder,"creator.json");
  const server = new McpServer({ name:"modx-cli", version:"1.0.0" });
  const actions = {
    read:async () => {
      let manifest;
      try { manifest=JSON.parse(await readFile(manifestPath,"utf8")); }
      catch (error) {
        if (error.code === "ENOENT") throw Error("This project has no modx.json yet. Run modx init in the project folder first.");
        throw error;
      }
      let settings=blankSettings();
      try { settings={ ...settings, ...JSON.parse(await readFile(settingsPath,"utf8")) }; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      return { project:folder, manifest, settings };
    },
    writeDesign:async manifest => {
      validate(manifest,false);
      const data=JSON.stringify(manifest,null,2)+"\n";
      if (Buffer.byteLength(data)>65536) throw Error("modx.json exceeds 64 KiB.");
      const temp=join(folder,`.modx.json.tmp-${process.pid}-${Date.now()}`);
      await writeFile(temp,data,{flag:"wx"});
      const { rename } = await import("node:fs/promises");
      await rename(temp,manifestPath);
      return { ok:true, file:"modx.json" };
    },
    validate:async draft => {
      const source=await readFile(manifestPath);
      if (source.length>65536) throw Error("modx.json exceeds 64 KiB.");
      let manifest;
      try { manifest=JSON.parse(source.toString("utf8")); }
      catch (error) { throw Error(`Invalid modx.json syntax. ${error.message}`); }
      validate(manifest,!draft);
      return { valid:true, type:draft?"draft":"complete package", file:"modx.json" };
    },
    writeSettings:async update => {
      let current=blankSettings();
      try { current={ ...current, ...JSON.parse(await readFile(settingsPath,"utf8")) }; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      const settings=validSettings({ ...current, ...update });
      await writeFile(settingsPath,JSON.stringify(settings,null,2)+"\n");
      return { ok:true, file:"creator.json" };
    },
    importAssets:paths => importAssets(folder, paths),
    inspectAsset:path => inspectAsset(folder, path),
  };
  registerDesignTools(server,actions);
  const transport=new StdioServerTransport();
  await server.connect(transport);
}
