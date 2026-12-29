import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod/v4";

export async function handleMcpRequest(req, res, body, actions) {
  const server = new McpServer({ name: "modx-creator", version: "1.0.0" });
  const result = value => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
  server.registerTool("get_preview", { description: "Read the current Mod X Community design and game overlay settings shown in Creator." }, async () => result(await actions.read()));
  server.registerTool("set_design", { description: "Replace modx.json with a complete validated Community design. Creator immediately refreshes its preview.", inputSchema: { manifest: z.record(z.string(), z.unknown()) } }, async ({ manifest }) => result(await actions.writeDesign(manifest)));
  server.registerTool("set_preview_settings", { description: "Set the game executable used for overlay preview and optional repository details.", inputSchema: { game_executable: z.string().max(120).optional(), repository: z.string().max(200).optional(), tag: z.string().max(80).optional() } }, async settings => result(await actions.writeSettings(settings)));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once("finish", () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
