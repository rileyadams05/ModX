import * as z from "zod/v4";

const result = value => ({ content:[{ type:"text", text:JSON.stringify(value) }] });

export function registerDesignTools(server, actions) {
  server.registerTool("get_design", {
    description:"Read the current Mod X Community package design and optional Creator preview settings from the selected project folder.",
  }, async () => result(await actions.read()));

  server.registerTool("set_design", {
    description:"Write a complete Mod X Community design manifest to the selected project. The CLI validates the real Mod X manifest and layout rules before saving.",
    inputSchema:{ manifest:z.record(z.string(),z.unknown()) },
  }, async ({ manifest }) => result(await actions.writeDesign(manifest)));

  server.registerTool("import_assets", {
    description:"Copy existing creator-supplied DLL, CT, mod, or support files into this project and declare them in modx.json. This does not execute or inspect their behavior. Describe the appropriate controls with set_design.",
    inputSchema:{ paths:z.array(z.string().min(1)).min(1).max(32) },
  }, async ({ paths }) => result(await actions.importAssets(paths)));

  server.registerTool("inspect_asset", {
    description:"Read a bounded text preview or binary header of a file declared in modx.json. This never executes the file or infers its cheat behavior.",
    inputSchema:{ path:z.string().min(1) },
  }, async ({ path }) => result(await actions.inspectAsset(path)));

  server.registerTool("validate_design", {
    description:"Validate the current design as a draft or as a complete package manifest.",
    inputSchema:{ draft:z.boolean().default(true) },
  }, async ({ draft }) => result(await actions.validate(draft)));

  server.registerTool("set_preview_settings", {
    description:"Set the optional game executable and source details used by the separate Mod X Creator preview. This does not launch a game or publish anything.",
    inputSchema:{
      game_executable:z.string().max(120).optional(),
      repository:z.string().max(200).optional(),
      tag:z.string().max(80).optional(),
    },
  }, async settings => result(await actions.writeSettings(settings)));

  server.registerTool("get_design_spec", {
    description:"Return the actual Mod X Community manifest, control, file, and overlay constraints used by the CLI validator.",
  }, async () => result({
    manifest:{
      required:["name","game","game_version","author","description"],
      topic:"mod-x-community",
      files:["cheat_file","mod_file","files[] with role cheat|mod|support, safe relative path, optional SHA-256"],
      releaseRules:["Declare the actual cheat, mod and support files that the creator provides.","Do not invent or claim assets that do not exist."],
    },
    layout:{
      bindings:"Unique ASCII IDs, 1–80 characters, using letters, digits, underscore, or hyphen.",
      groups:"Ordered groups with plain-text labels and controls.",
      controls:["toggle","apply","slider","stepper"],
      sliderAndStepper:"Integer min and max with a positive step that evenly divides the range.",
    },
    overlay:{
      colors:"Six-digit hex colors.",
      rowHeight:"28–70 pixels.",
      width:"260–720 pixels, optional.",
      height:"280–900 pixels, optional.",
      anchor:["top-left","top-right","bottom-left","bottom-right"],
      margin:"0–100 pixels, optional.",
    },
  }));
}

