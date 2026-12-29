import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleMcpRequest } from "../creator/mcp-server.mjs";

test("Creator MCP tools read and update the live preview", async () => {
  let manifest = { name:"Example", game:"Example Game", game_version:"1", author:"Tester", description:"Preview", topic:"mod-x-community", layout:{bindings:[],groups:[]} };
  let settings = { game_executable:"", repository:"", tag:"" };
  const actions = {
    read: async () => ({ manifest, settings }),
    writeDesign: async value => { manifest = value; return { ok:true }; },
    writeSettings: async value => { settings = { ...settings, ...value }; return { ok:true }; },
    importAssets: async paths => ({ imported:paths }),
    inspectAsset: async path => ({ path, format:"text" })
  };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    await handleMcpRequest(req, res, JSON.parse(body), actions);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    const call = async (id, method, params = {}) => {
      const response = await fetch(url, { method:"POST", headers:{ "Content-Type":"application/json", Accept:"application/json, text/event-stream" }, body:JSON.stringify({ jsonrpc:"2.0", id, method, params }) });
      assert.equal(response.status, 200);
      return response.json();
    };
    const init = await call(1, "initialize", { protocolVersion:"2025-06-18", capabilities:{}, clientInfo:{ name:"test", version:"1" } });
    assert.equal(init.result.serverInfo.name, "modx-creator");
    const tools = await call(2, "tools/list");
    assert.deepEqual(tools.result.tools.map(tool => tool.name), ["get_preview", "set_design", "import_assets", "inspect_asset", "set_preview_settings"]);
    const next = { ...manifest, name:"Changed design" };
    await call(3, "tools/call", { name:"set_design", arguments:{ manifest:next } });
    await call(4, "tools/call", { name:"set_preview_settings", arguments:{ game_executable:"Game.exe" } });
    const state = await call(5, "tools/call", { name:"get_preview", arguments:{} });
    assert.equal(JSON.parse(state.result.content[0].text).manifest.name, "Changed design");
    assert.equal(JSON.parse(state.result.content[0].text).settings.game_executable, "Game.exe");
  } finally { server.close(); }
});
