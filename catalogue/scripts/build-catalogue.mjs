import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gamesRoot = join(root, "games");
const directories = (await readdir(gamesRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const games = [];
const ids = new Set();
const storeIds = new Set();

for (const directory of directories) {
  const manifest = JSON.parse(await readFile(join(gamesRoot, directory, "manifest.json"), "utf8"));
  if (!/^[a-z0-9-]+$/.test(manifest.gameId) || manifest.gameId !== directory || ids.has(manifest.gameId)) {
    throw new Error(`Invalid or duplicate gameId: ${manifest.gameId}`);
  }
  ids.add(manifest.gameId);
  for (const [source, value] of Object.entries(manifest.identifiers ?? {})) {
    const key = `${source}:${String(value).toLowerCase()}`;
    if (storeIds.has(key)) throw new Error(`Duplicate store identity: ${key}`);
    storeIds.add(key);
  }
  games.push(manifest);
}

const revision = process.env.MODX_CATALOGUE_REVISION || "2026-09-16.1";
const output = {
  schemaVersion: 1,
  revision,
  generatedAt: new Date().toISOString(),
  games,
};
await writeFile(join(root, "catalogue.json"), `${JSON.stringify(output, null, 2)}\n`, "utf8");
console.log(`Wrote ${games.length} game manifests at revision ${revision}.`);
