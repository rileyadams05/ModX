#!/usr/bin/env node
import { readFile, writeFile, rename, realpath, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, isAbsolute } from "node:path";

const help = `Mod X CLI
Usage
  modx mcp serve FOLDER
  modx prompt FOLDER [--web]
  modx init FOLDER --name NAME --game GAME --game-version VERSION --author AUTHOR --description TEXT
  modx show FOLDER
  modx set FOLDER FIELD VALUE
  modx group FOLDER LABEL
  modx control FOLDER GROUP KIND BINDING LABEL [--min N --max N --step N]
  modx file FOLDER add ROLE PATH
  modx overlay FOLDER --title TEXT --accent '#6633cc' --background '#10131c' --text '#ffffff' --row-height 40 [--width 372 --height 490 --anchor top-left --margin 20]
  modx seal FOLDER
  modx validate FOLDER [--draft]
  modx publish FOLDER --repo OWNER/REPO --tag VERSION

FIELD is name, game, game_version, author, description, cheat_file, mod_file, topic or repository.
The CLI helps your AI design the controls and overlay. Your AI packages the result; Mod X imports it into Community.`;

function aiPrompt(folder, web, existing) {
  const source = web
    ? "For a web AI, work in a repository or attachment you can access. The current modx.json, if present, is included below. Do not require the Mod X application source."
    : `Work in this creator project: ${JSON.stringify(resolve(folder))}. Read its existing modx.json before editing. Do not require the Mod X application source.`;
  return `Help me design a Mod X Community cheat/mod package. You are the designer; Mod X only renders the result. Ask me for missing game, version, author, and visual/interaction preferences before choosing controls or styling. Preserve existing work and compiled assets.\n\n${source}\n\nCreate or update one UTF-8 modx.json of at most 64 KiB. Set topic to mod-x-community. Required nonempty strings: name, game, game_version, author, description. Declare each finished cheat/mod/support asset in files as {"role":"cheat|mod|support","path":"safe/relative/path","sha256":"optional 64-digit hex"}; include at least one cheat or mod. Do not invent compiled files or claim to have built them.\n\nFor the Community cheat list, layout.bindings is an array of unique 1–80 character ASCII letters, digits, underscores or hyphens. layout.groups is an ordered array of {"label":"...","controls":[...]}. Each control has label, kind (toggle, apply, slider or stepper), and a binding declared once in layout.bindings. Optional hotkey and badge are plain text. Sliders and steppers need integer min, max and positive step dividing the range evenly. Toggles and Apply controls have no numeric fields. The controls and groups are designed by you from my requirements, with no presets.\n\nFor the Community overlay, overlay may define title, accent, background and text as six-digit hex colors, row_height (28–70), width (260–720), height (280–900), anchor (top-left, top-right, bottom-left or bottom-right), and margin (0–100). Choose these from my design preferences. The overlay uses the same declared groups and controls. Keep the manifest declarative: no scripts, process actions, executable commands or arbitrary HTML.\n\nAfter each revision, validate the project with the standalone Mod X Creator CLI: modx validate FOLDER (or node modx-cli.mjs validate FOLDER). Fix validation errors. To preview in Mod X, package modx.json and the declared built files in a ZIP or RAR, then import it in that game's Community section. Mod X does not design or compile the files. When I approve the result, seal checksums with modx seal FOLDER and prepare the final release archive. Do not change Mod X's application source or official catalogue.${web && existing ? `\n\nCurrent modx.json:\n${existing}` : ""}`;
}

const fail = message => { throw Error(message); };
const object = value => value!==null && typeof value==="object" && !Array.isArray(value);
const fields = (value, allowed, where) => {
  if(!object(value)) fail(where+" must be an object");
  for(const key of Object.keys(value)) if(!allowed.includes(key)) fail(where+" has unsupported field "+key);
};
const text = (v, max=256) => typeof v==="string" && v.trim().length>0 && Buffer.byteLength(v,"utf8")<=max && !/[\x00-\x1f\x7f-\x9f]/.test(v);
const safePart = part => part && part!=="." && part!==".." && Buffer.byteLength(part,"utf8")<=150 &&
  !/[<>:"|?*\x00-\x1f\x7f-\x9f]/.test(part) && !/[. ]$/.test(part) &&
  !/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(part);
const safeFile = path => typeof path==="string" && path.length>0 && Buffer.byteLength(path,"utf8")<=512 && !isAbsolute(path) &&
  !/^[\\/@-]/.test(path) && path.split(/[\\/]/).every(safePart);
const repository = value => typeof value==="string" && /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/?$/.test(value) &&
  value.split("/").slice(3,5).every(part=>part!=="."&&part!=="..");
const int = value => Number.isInteger(value);
const hex = value => typeof value==="string" && /^#[0-9a-fA-F]{6}$/.test(value);
const options = words => {
  const result={};
  for(let i=0;i<words.length;i+=2) {
    if(!words[i]?.startsWith("--") || words[i+1]===undefined) fail("Expected --option value");
    result[words[i].slice(2)]=words[i+1];
  }
  return result;
};
const destination = folder => resolve(folder,"modx.json");
async function load(folder) {
  const file=destination(folder);
  const source=await readFile(file);
  if(source.length>65536) fail("modx.json exceeds 64 KiB");
  try { return JSON.parse(source.toString("utf8")); }
  catch(e) { fail("Invalid modx.json syntax. "+e.message); }
}
function validate(m, complete=true) {
  fields(m,["overlay","name","game","game_version","file_version","author","description","files","cheat_file","mod_file","version","sha256","mod_sha256","repository","topic","topics","layout"],"modx.json");
  for(const key of ["name","game","game_version","author"]) if(!text(m[key])) fail(key+" needs 1–256 plain characters");
  if(!text(m.description,4096)) fail("description needs 1–4096 plain characters");
  if(m.version!==undefined && !text(m.version)) fail("version needs 1–256 plain characters");
  if(m.file_version!==undefined && (!text(m.file_version)||!/[0-9]/.test(m.file_version)||!/^[0-9., ]+$/.test(m.file_version))) fail("file_version needs a numeric executable version");
  if(m.repository!==undefined && !repository(m.repository)) fail("repository must be a GitHub repository URL");
  if(m.topic!==undefined && !text(m.topic)) fail("topic needs a name");
  if(m.topics!==undefined && (!Array.isArray(m.topics)||m.topics.some(t=>!text(t)))) fail("topics need a list of names");
  if(m.topic!=="mod-x-community" && !m.topics?.includes?.("mod-x-community")) fail("topic must include mod-x-community");
  const files=[];
  if(m.files!==undefined && !Array.isArray(m.files)) fail("files must be a list");
  for(const key of ["cheat_file","mod_file"]) if(m[key]!==undefined || m[key==="cheat_file"?"sha256":"mod_sha256"]!==undefined) files.push([key,m[key],m[key==="cheat_file"?"sha256":"mod_sha256"],key==="cheat_file"?"cheat":"mod"]);
  for(const [i,f] of (m.files??[]).entries()) {
    fields(f,["role","path","sha256"],"files["+i+"]");
    if(!["cheat","mod","support"].includes(f.role)) fail("files["+i+"].role must be cheat, mod or support");
    files.push(["files["+i+"].path",f.path,f.sha256,f.role]);
  }
  if(complete && !files.length) fail("Declare a cheat_file, mod_file or files entry");
  if(complete && (m.files??[]).every(f=>f.role==="support") && !m.cheat_file && !m.mod_file) fail("Declare a cheat or mod file");
  if(files.length>255) fail("At most 255 files plus modx.json are supported");
  const seen=new Set();
  for(const [key,path,sha,role] of files){
    if(!safeFile(path)||path.split(/[\\/]/).at(-1).toLowerCase()==="modx.json") fail(key+" needs a safe relative path");
    if(complete && /\.ct$/i.test(path)) fail(key+" cannot include a .CT project file in the release archive");
    if(complete && role==="cheat" && !/\.dll$/i.test(path)) fail(key+" must name a compiled .DLL for a cheat release");
    const normalized=path.replaceAll("\\","/").toLowerCase();
    if(seen.has(normalized)) fail(key+" duplicates a package file");
    seen.add(normalized);
    if(sha!==undefined && !/^[0-9a-fA-F]{64}$/.test(sha)) fail(key+" has an invalid SHA-256");
  }
  if(m.layout!==undefined){
    fields(m.layout,["bindings","groups"],"layout");
    if(!Array.isArray(m.layout.bindings)||!Array.isArray(m.layout.groups)) fail("layout needs bindings and groups");
    const ids=new Set(m.layout.bindings);
    if(ids.size!==m.layout.bindings.length || [...ids].some(id=>typeof id!=="string"||!/^[A-Za-z0-9_-]{1,80}$/.test(id))) fail("layout.bindings need unique IDs");
    const used=new Set();
    for(const [i,g] of m.layout.groups.entries()){
      fields(g,["label","controls"],"layout.groups["+i+"]");
      if(!text(g.label)||!Array.isArray(g.controls)) fail("layout.groups["+i+"] needs label and controls");
      for(const [j,c] of g.controls.entries()){
        const at="layout.groups["+i+"].controls["+j+"]";
        fields(c,["label","kind","binding","badge","hotkey","min","max","step","initial"],at);
        if(!text(c.label)||!["toggle","apply","slider","stepper"].includes(c.kind)) fail(at+" needs label and kind");
        if(!ids.has(c.binding)||used.has(c.binding)) fail(at+".binding must reference an unused ID");
        used.add(c.binding);
        for(const key of ["hotkey","badge"]) if(c[key]!==undefined && !text(c[key])) fail(at+"."+key+" needs short plain text");
        if(["slider","stepper"].includes(c.kind)){
          if(!int(c.min)||!int(c.max)||!int(c.step??1)||c.min>=c.max||(c.step??1)<=0||(c.max-c.min)%(c.step??1)) fail(at+" needs min, max and an even positive step");
          if([c.min,c.max,c.step??1].some(n=>n< -2147483648||n>2147483647)) fail(at+" numeric values must fit a signed 32-bit integer");
          if(c.initial!==undefined && (!int(c.initial)||c.initial< -2147483648||c.initial>2147483647||c.initial<c.min||c.initial>c.max||(c.initial-c.min)%(c.step??1))) fail(at+".initial must align to the numeric range");
        }else if(["min","max","step"].some(key=>key in c)) fail(at+" cannot have numeric fields");
        else if(c.initial!==undefined && (c.kind==="apply"||typeof c.initial!=="boolean")) fail(at+".initial must be a boolean on toggles only");
      }
    }
  }
  if(m.overlay!==undefined){
    const o=m.overlay;
    fields(o,["title","accent","background","text","row_height","width","height","anchor","margin"],"overlay");
    if(!text(o.title,60)||!hex(o.accent)||!hex(o.background)||!hex(o.text)||!int(o.row_height)||o.row_height<28||o.row_height>70) fail("overlay needs title, three hex colors and row_height 28–70");
    if(o.width!==undefined && (!int(o.width)||o.width<260||o.width>720)) fail("overlay.width needs 260–720 pixels");
    if(o.height!==undefined && (!int(o.height)||o.height<280||o.height>900)) fail("overlay.height needs 280–900 pixels");
    if(o.anchor!==undefined && !["top-left","top-right","bottom-left","bottom-right"].includes(o.anchor)) fail("overlay.anchor needs a screen corner");
    if(o.margin!==undefined && (!int(o.margin)||o.margin<0||o.margin>100)) fail("overlay.margin needs 0–100 pixels");
  }
  return m;
}
async function save(folder,m) {
  validate(m,false);
  const path=destination(folder), bytes=Buffer.from(JSON.stringify(m,null,2)+"\n");
  if(bytes.length>65536) fail("modx.json exceeds 64 KiB");
  const temp=path+".tmp-"+process.pid;
  await writeFile(temp,bytes,{flag:"wx"});
  await rename(temp,path);
  return path;
}
async function main(args) {
  const [command,folder,...rest]=args;
  if(!command||command==="help"||command==="--help") return console.log(help);
  if(command==="mcp") {
    if(folder!=="serve"||!rest[0]||rest.length!==1) fail("Use mcp serve FOLDER");
    const {serveMcp}=await import("./mcp-server.mjs");
    await serveMcp(rest[0]);
    return;
  }
  if(!folder) fail(help);
  if(command==="prompt"){
    if(rest.length && !(rest.length===1 && rest[0]==="--web")) fail("Use prompt FOLDER [--web]");
    let existing;
    if(rest[0]==="--web") {
      try { existing=(await readFile(destination(folder))).toString("utf8"); }
      catch(error) { if(error.code!=="ENOENT") throw error; }
      if(existing && Buffer.byteLength(existing,"utf8")>65536) fail("modx.json exceeds 64 KiB");
    }
    return console.log(aiPrompt(folder,rest[0]==="--web",existing).replace(
      "You are the designer; Mod X only renders the result.",
      "You design the controls and overlay. Mod X imports the archive and displays the package in Community."
    ).replace(
      "After each revision, validate the project with the standalone Mod X Creator CLI: modx validate FOLDER (or node modx-cli.mjs validate FOLDER). Fix validation errors. To preview in Mod X, package modx.json and the declared built files in a ZIP or RAR, then import it in that game's Community section.",
      "Validate design drafts with modx validate FOLDER --draft (or node modx-cli.mjs validate FOLDER --draft). Show me the controls and overlay for review, and revise them until I am happy with the design. After you build and package the release, I can test its layout by importing the ZIP or RAR in Mod X. The app extracts the archive, finds a compatible 7-Zip or RAR tool when needed, and imports the package into the game's Community section."
    ).replace(
      "When I approve the result, seal checksums with modx seal FOLDER and prepare the final release archive.",
      "Once I am happy with the design, implement and build the working Windows cheat DLL. Declare that real DLL in modx.json as cheat_file or a files entry with role cheat. Keep the editable .CT project outside the release archive. Run modx validate FOLDER, seal checksums with modx seal FOLDER, then create the ZIP or RAR containing modx.json, the DLL, and any declared support files. Match the archive layout of a root modx.json and DLL, with optional README and LICENSE. The CLI handles the design and manifest; your AI builds the DLL and creates the archive."
    ));
  }
  if(command==="init"){
    const o=options(rest);
    const m={name:o.name,game:o.game,game_version:o["game-version"],author:o.author,description:o.description,topic:"mod-x-community",layout:{bindings:[],groups:[]}};
    // A creator can start with a blank canvas and add a compiled file later.
    for(const key of ["name","game","game_version","author"]) if(!text(m[key])) fail(key+" is required");
    if(!text(m.description,4096)) fail("description is required");
    await mkdir(folder,{recursive:true});
    await writeFile(destination(folder),JSON.stringify(m,null,2)+"\n",{flag:"wx"});
    return console.log(destination(folder));
  }
  if(command==="publish"){
    const o=options(rest);
    const {publish}=await import("./publish.mjs");
    return console.log(await publish(folder,o.repo,o.tag));
  }
  const m=await load(folder);
  if(command==="show") return console.log(JSON.stringify(m,null,2));
  if(command==="validate") {
    if(rest.length && !(rest.length===1 && rest[0]==="--draft")) fail("Use validate FOLDER [--draft]");
    validate(m,rest[0]!=="--draft");
    return console.log(rest[0]==="--draft"?"Valid Mod X community draft":"Valid Mod X community manifest");
  }
  if(command==="set"){
    const [key,value]=rest;
    if(!["name","game","game_version","author","description","cheat_file","mod_file","topic","repository"].includes(key)||value===undefined) fail("Invalid field");
    m[key]=value;
  }else if(command==="group"){
    if(!text(rest[0])) fail("Group needs a label");
    m.layout??={bindings:[],groups:[]};
    m.layout.groups.push({label:rest[0],controls:[]});
  }else if(command==="control"){
    const [group,kind,binding,label,...tail]=rest;
    const g=m.layout?.groups?.find(g=>g.label===group);
    if(!g) fail("Group not found");
    const c={label,kind,binding};
    if(["slider","stepper"].includes(kind)){
      const o=options(tail);
      c.min=Number(o.min);c.max=Number(o.max);c.step=Number(o.step??1);
    }
    m.layout.bindings.push(binding);g.controls.push(c);
  }else if(command==="file"){
    const [action,role,path]=rest;
    if(action!=="add"||!["cheat","mod","support"].includes(role)||!safeFile(path)) fail("Use file FOLDER add cheat|mod|support RELATIVE_PATH");
    m.files??=[];
    m.files.push({role,path});
  }else if(command==="overlay"){
    const o=options(rest);
    m.overlay={title:o.title,accent:o.accent,background:o.background,text:o.text,row_height:Number(o["row-height"])};
    for(const key of ["width","height","margin"]) if(o[key]!==undefined) m.overlay[key]=Number(o[key]);
    if(o.anchor!==undefined) m.overlay.anchor=o.anchor;
  }else if(command==="seal"){
    validate(m);
    const root=await realpath(folder);
    const hash=async relative=>{
      const full=await realpath(resolve(root,relative.replaceAll("\\","/")));
      if(!full.toLowerCase().startsWith((root+"\\").toLowerCase()) && !full.toLowerCase().startsWith((root+"/").toLowerCase())) fail("Package file escapes the project folder");
      return createHash("sha256").update(await readFile(full)).digest("hex");
    };
    for(const [key,sha] of [["cheat_file","sha256"],["mod_file","mod_sha256"]]) if(m[key]) {
      m[sha]=await hash(m[key]);
    }
    for(const f of m.files??[]) f.sha256=await hash(f.path);
  }else fail(help);
  return console.log(await save(folder,m));
}
if(import.meta.url===new URL("file://"+process.argv[1]?.replaceAll("\\","/")).href) {
  main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
}
export {validate,main,aiPrompt};
