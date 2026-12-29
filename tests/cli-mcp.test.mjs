import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const toolValue = response => JSON.parse(response.content[0].text);

test("standalone CLI MCP edits a real project over stdio", { timeout: 15000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), "modx-cli-mcp-"));
  const client = new Client({ name:"modx-cli-test", version:"1.0.0" });
  const entry = process.env.MODX_CLI_ENTRY || resolve("cli/modx-cli.mjs");
  const transport = new StdioClientTransport({ command:process.execPath, args:[entry, "mcp", "serve", folder], stderr:"pipe" });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(tool => tool.name);
    assert.deepEqual(names, ["get_design", "set_design", "validate_design", "set_preview_settings", "get_design_spec"]);
    const spec = toolValue(await client.callTool({ name:"get_design_spec", arguments:{} }));
    assert.equal(spec.manifest.topic, "mod-x-community");
    const manifest = { name:"Example", game:"Example Game", game_version:"1", author:"Tester", description:"Preview", topic:"mod-x-community", layout:{bindings:["health"],groups:[{label:"Player",controls:[{label:"Infinite health",kind:"toggle",binding:"health"}]}]} };
    assert.equal((await client.callTool({ name:"set_design", arguments:{ manifest } })).isError, undefined);
    assert.deepEqual(JSON.parse(await readFile(join(folder, "modx.json"), "utf8")), manifest);
    const state = toolValue(await client.callTool({ name:"get_design", arguments:{} }));
    assert.equal(state.manifest.layout.groups[0].controls[0].binding, "health");
    assert.equal(toolValue(await client.callTool({ name:"validate_design", arguments:{ draft:true } })).valid, true);
    const invalid = await client.callTool({ name:"set_design", arguments:{ manifest:{ ...manifest, topic:"wrong" } } });
    assert.equal(invalid.isError, true);
    assert.deepEqual(JSON.parse(await readFile(join(folder, "modx.json"), "utf8")), manifest);
    await client.callTool({ name:"set_preview_settings", arguments:{ game_executable:"Example.exe" } });
    assert.equal(JSON.parse(await readFile(join(folder, "creator.json"), "utf8")).game_executable, "Example.exe");
  } finally {
    await client.close();
    assert.equal(resolve(dirname(folder)), resolve(tmpdir()));
    await rm(folder, { recursive:true, force:true });
  }
});
