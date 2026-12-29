import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { assetStatus, importAssets } from "../cli/import-assets.mjs";
import { validate } from "../cli/modx-cli.mjs";

test("creator imports arbitrary cheat and mod formats into a blank preview", async () => {
  const root = await mkdtemp(join(tmpdir(), "modx-import-"));
  const folder = join(root, "project");
  try {
    await mkdir(folder);
    await writeFile(join(folder, "modx.json"), JSON.stringify({ name:"", game:"", game_version:"", author:"", description:"", topic:"mod-x-community", layout:{ bindings:[], groups:[] } }));
    const dll = join(root, "Trainer.dll"), ct = join(root, "Editable.CT"), custom = join(root, "patch.custom");
    await Promise.all([writeFile(dll, "DLL"), writeFile(ct, "CT"), writeFile(custom, "MOD")]);
    const result = await importAssets(folder, [dll, ct, custom]);
    assert.deepEqual(result.manifest.files.map(file => file.role), ["support", "support", "support"]);
    assert.equal(await readFile(join(folder, "assets", "patch.custom"), "utf8"), "MOD");
    assert.equal(result.manifest.layout.groups.length, 0);
    assert.deepEqual((await assetStatus(folder, result.manifest)).missing, []);
    assert.doesNotThrow(() => validate({ ...result.manifest, name:"Pack", game:"Game", game_version:"1", author:"Creator", description:"Design" }, false));
  } finally { await rm(root, { recursive:true, force:true }); }
});

test("creator preserves paths and controls from an existing modx.json", async () => {
  const root = await mkdtemp(join(tmpdir(), "modx-import-"));
  const folder = join(root, "project");
  try {
    await mkdir(folder);
    await writeFile(join(folder, "modx.json"), "{}");
    const manifest = { name:"Pack", game:"Game", game_version:"1", author:"Creator", description:"Design", topic:"mod-x-community", files:[{ role:"cheat", path:"bin/Trainer.dll" }], layout:{ bindings:["level"], groups:[{ label:"Options", controls:[{ label:"Level", kind:"stepper", binding:"level", min:0, max:10, step:1 }] }] } };
    const source = join(root, "modx.json"), dll = join(root, "Trainer.dll");
    await Promise.all([writeFile(source, JSON.stringify(manifest)), writeFile(dll, "DLL")]);
    const result = await importAssets(folder, [source, dll]);
    assert.equal(result.manifest.files.length, 1);
    assert.equal(result.manifest.layout.groups[0].controls[0].kind, "stepper");
    assert.equal(await readFile(join(folder, "bin", "Trainer.dll"), "utf8"), "DLL");
  } finally { await rm(root, { recursive:true, force:true }); }
});

test("creator extracts a ZIP into an internal draft without creating modx.json", async () => {
  const root = await mkdtemp(join(tmpdir(), "modx-archive-test-"));
  const source = join(root, "source"), project = join(root, "project"), archive = join(root, "trainer.zip");
  try {
    await mkdir(join(source, "config"), { recursive:true });
    await mkdir(project);
    await Promise.all([writeFile(join(source, "Trainer.asi"), "binary fixture"), writeFile(join(source, "config", "Trainer.ini"), "[Trainer]\nToggle=F1\n")]);
    execFileSync("tar", ["-a", "-cf", archive, "-C", source, "."]);
    const result = await importAssets(project, [archive], { manifestName:".creator-draft" });
    assert.equal(result.imported.length, 2);
    assert.equal(await readFile(join(project, "assets", "config", "Trainer.ini"), "utf8"), "[Trainer]\nToggle=F1\n");
    await assert.rejects(readFile(join(project, "modx.json"), "utf8"), { code:"ENOENT" });
    assert.equal(result.manifest.layout.groups.length, 0);
    const renamed = join(root, "trainer.custom");
    const second = join(root, "second");
    await copyFile(archive, renamed);
    await mkdir(second);
    assert.equal((await importAssets(second, [renamed], { manifestName:".creator-draft" })).imported.length, 2);
  } finally { await rm(root, { recursive:true, force:true }); }
});
