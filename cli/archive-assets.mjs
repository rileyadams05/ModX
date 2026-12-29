import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, mkdtemp, open, readdir, realpath, rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

const run = promisify(execFile);
const archives = /\.(zip|rar|7z|tar|tgz|tar\.gz)$/i;
const safePart = part => part && part !== "." && part !== ".." && !/[<>:"|?*\x00-\x1f\x7f-\x9f]/.test(part) && !/[. ]$/.test(part) && !/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(part);
export const isArchive = name => archives.test(name);
export async function isArchiveFile(path) {
  if (isArchive(path)) return true;
  const handle = await open(path, "r");
  try {
    const bytes = Buffer.alloc(512);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    const head = bytes.subarray(0, bytesRead);
    return head.subarray(0,2).equals(Buffer.from([0x50,0x4b])) ||
      head.subarray(0,7).equals(Buffer.from([0x52,0x61,0x72,0x21,0x1a,0x07,0x00])) ||
      head.subarray(0,6).equals(Buffer.from([0x37,0x7a,0xbc,0xaf,0x27,0x1c])) ||
      head.subarray(257,262).toString() === "ustar";
  } finally { await handle.close(); }
}
export const safeRelative = name => typeof name === "string" && name.length > 0 && name.length <= 512 && !/^[\\/@-]/.test(name) && name.replaceAll("\\", "/").split("/").every(safePart);

export async function extractArchive(source, consume) {
  const { stdout } = await run("tar", ["-tf", source], { windowsHide:true, timeout:30000, maxBuffer:2 * 1024 * 1024 });
  const entries = stdout.split(/\r?\n/).filter(Boolean).map(name => name.replaceAll("\\", "/").replace(/^(\.\/)+/, "").replace(/\/$/, "")).filter(Boolean);
  if (!entries.length || entries.length > 512 || entries.some(name => !safeRelative(name))) throw Error("Archive has unsafe paths or too many entries.");
  const { stdout:details } = await run("tar", ["-tvf", source], { windowsHide:true, timeout:30000, maxBuffer:2 * 1024 * 1024 });
  if (details.split(/\r?\n/).filter(Boolean).some(line => !/^[-d]/.test(line))) throw Error("Archive links and special entries are not supported.");
  const temporary = await mkdtemp(join(tmpdir(), "modx-creator-archive-"));
  try {
    await run("tar", ["-xf", source, "-C", temporary], { windowsHide:true, timeout:120000, maxBuffer:2 * 1024 * 1024 });
    const files = [];
    let total = 0;
    const visit = async dir => {
      for (const item of await readdir(dir, { withFileTypes:true })) {
        const full = join(dir, item.name);
        const info = await lstat(full);
        if (info.isSymbolicLink()) throw Error("Archive links are not supported.");
        if (info.isDirectory()) await visit(full);
        else if (info.isFile()) {
          const name = relative(temporary, full).replaceAll("\\", "/");
          if (!safeRelative(name)) throw Error("Archive contains an unsafe path.");
          total += info.size;
          if (info.size > 1024 ** 3 || total > 2 * 1024 ** 3 || files.length >= 512) throw Error("Archive exceeds Creator import limits.");
          files.push({ source:full, relative:name });
        } else throw Error("Archive contains an unsupported entry.");
      }
    };
    await visit(temporary);
    if (!files.length) throw Error("Archive contains no files.");
    return await consume(files);
  } finally {
    const root = await realpath(tmpdir());
    const target = await realpath(temporary);
    if (!target.toLowerCase().startsWith((root + sep).toLowerCase())) throw Error("Temporary archive path escaped the system temp folder.");
    await rm(target, { recursive:true, force:true });
  }
}
