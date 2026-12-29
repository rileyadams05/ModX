import { readFile, stat, realpath, copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validate, main as cli } from "./modx-cli.mjs";

const exec = promisify(execFile);
const run = (file, args, timeout = 120000) => exec(file, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 });

export async function publish(folder, repo, tag) {
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) || repo.split("/").includes("..")) throw Error("Enter owner/repository.");
  if (!/^v?[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(tag)) throw Error("Enter a release tag.");
  const path = join(folder, "modx.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  validate(manifest, true);
  await cli(["seal", folder]);
  const files = ["modx.json", ...(manifest.files || []).map(f => f.path), ...[manifest.cheat_file, manifest.mod_file].filter(Boolean)];
  const root = await realpath(folder);
  for (const relative of files) {
    const source = await realpath(resolve(folder, relative));
    if (!source.toLowerCase().startsWith((root + "\\").toLowerCase())) throw Error("A declared file escapes the creator folder.");
    if (!(await stat(source)).isFile()) throw Error("A declared file is not a regular file.");
  }
  await run("gh", ["auth", "status"]);
  await run("gh", ["repo", "view", repo, "--json", "name"]);
  const archive = join(folder, `ModX-${tag}.zip`);
  const staging = await mkdtemp(join(tmpdir(), "modx-creator-"));
  try {
    for (const relative of files) {
      const target = join(staging, relative);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(resolve(folder, relative), target);
    }
    const quote = value => "'" + value.replaceAll("'", "''") + "'";
    await run("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path ${quote(join(staging, "*"))} -DestinationPath ${quote(archive)} -Force`]);
  } finally { await rm(staging, { recursive: true, force: true }); }
  await run("gh", ["release", "create", tag, archive, "--repo", repo, "--title", `${manifest.name} ${tag}`, "--notes", manifest.description]);
  return `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
}
