import { copyFile, lstat, mkdir, open, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { validate } from "./modx-cli.mjs";

const safeName = name => /^[^<>:"|?*\\/\x00-\x1f\x7f-\x9f]{1,150}$/.test(name) && !/[. ]$/.test(name) && !/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(name);
const roleFor = name => /\.(dll|ct)$/i.test(name) ? "cheat" : "mod";

export async function importAssets(folder, paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 32) throw Error("Choose 1–32 files to import.");
  const root = resolve(folder);
  const manifestPath = join(root, "modx.json");
  const sources = [];
  for (const path of paths) {
    if (typeof path !== "string" || !path || path.length > 4096) throw Error("Invalid source path.");
    const source = resolve(path);
    const name = basename(source);
    if (!safeName(name)) throw Error(`Unsafe file name: ${name}`);
    const info = await stat(source);
    if (!info.isFile()) throw Error(`Only individual files can be imported: ${name}`);
    if (info.size > 1024 * 1024 * 1024) throw Error(`File exceeds 1 GiB: ${name}`);
    sources.push({ source, name });
  }
  const manifests = sources.filter(item => item.name.toLowerCase() === "modx.json");
  if (manifests.length > 1) throw Error("Choose only one modx.json.");
  let manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const blank = !manifest.name && !manifest.game && !manifest.author && !manifest.description;
  if (manifests.length) {
    const data = await readFile(manifests[0].source);
    if (data.length > 65536) throw Error("modx.json exceeds 64 KiB.");
    manifest = JSON.parse(data.toString("utf8"));
    validate(manifest, false);
  }
  const entries = [...(manifest.files ?? [])];
  const declared = [...entries, ...[manifest.cheat_file, manifest.mod_file].filter(Boolean).map(path => ({ path }))];
  const imported = [];
  const used = new Set();
  for (const item of sources) {
    if (item.name.toLowerCase() === "modx.json") continue;
    if (used.has(item.name.toLowerCase())) throw Error(`Two dropped files have the same name: ${item.name}`);
    used.add(item.name.toLowerCase());
    let relative = declared.find(entry => basename(entry.path).toLowerCase() === item.name.toLowerCase())?.path;
    if (!relative) {
      relative = `assets/${item.name}`;
      let index = 2;
      while (entries.some(entry => entry.path.toLowerCase() === relative.toLowerCase())) relative = `assets/${index++}-${item.name}`;
      entries.push({ role:roleFor(item.name), path:relative });
      declared.push({ path:relative });
    }
    const target = resolve(root, relative);
    if (!target.toLowerCase().startsWith((root + sep).toLowerCase())) throw Error("Asset path escapes Creator workspace.");
    await mkdir(resolve(target, ".."), { recursive:true });
    const parent = await realpath(resolve(target, ".."));
    if (parent.toLowerCase() !== root.toLowerCase() && !parent.toLowerCase().startsWith((root + sep).toLowerCase())) throw Error("Asset folder escapes Creator workspace.");
    try { if ((await lstat(target)).isSymbolicLink()) throw Error("Asset destination cannot be a symbolic link."); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (target.toLowerCase() !== item.source.toLowerCase()) await copyFile(item.source, target);
    imported.push({ name:item.name, path:relative });
  }
  manifest.files = entries;
  if (!blank || manifests.length) validate(manifest, false);
  await mkdir(root, { recursive:true });
  const output = JSON.stringify(manifest, null, 2) + "\n";
  if (Buffer.byteLength(output) > 65536) throw Error("modx.json exceeds 64 KiB.");
  await writeFile(manifestPath, output);
  return { imported, manifest };
}

export async function inspectAsset(folder, relative) {
  const root = await realpath(folder);
  const manifest = JSON.parse(await readFile(join(root, "modx.json"), "utf8"));
  const declared = [...(manifest.files ?? []).map(file => file.path), manifest.cheat_file, manifest.mod_file].filter(Boolean);
  if (typeof relative !== "string" || !declared.includes(relative)) throw Error("Inspect a file declared in modx.json.");
  const path = await realpath(resolve(root, relative));
  if (!path.toLowerCase().startsWith((root + sep).toLowerCase())) throw Error("Asset escapes Creator workspace.");
  const info = await stat(path);
  if (!info.isFile()) throw Error("Asset is not a file.");
  const handle = await open(path, "r");
  let bytes;
  try {
    bytes = Buffer.alloc(Math.min(info.size, 32768));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    bytes = bytes.subarray(0, bytesRead);
  } finally { await handle.close(); }
  const text = bytes.toString("utf8");
  const readable = !bytes.includes(0) && !text.includes("\ufffd") && !/[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(text);
  return { path:relative, size:info.size, format:readable?"text":"binary", preview:readable?text:undefined, header:readable?undefined:bytes.subarray(0,16).toString("hex"), truncated:info.size>bytes.length };
}

export async function assetStatus(folder, manifest) {
  const root = await realpath(folder);
  const declared = [...(manifest.files ?? []).map(file => file.path), manifest.cheat_file, manifest.mod_file].filter(Boolean);
  const available = [];
  const missing = [];
  for (const relative of declared) {
    try {
      const path = await realpath(resolve(root, relative));
      if (!path.toLowerCase().startsWith((root + sep).toLowerCase()) || !(await stat(path)).isFile()) throw Error("Not a package file");
      available.push(relative);
    } catch { missing.push(relative); }
  }
  return { available, missing };
}
