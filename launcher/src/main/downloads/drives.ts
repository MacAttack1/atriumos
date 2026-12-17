import type { Drive } from "../../shared/types";

type Num = bigint | number;
export type StatFs = (p: string) => Promise<{ bavail: Num; bsize: Num; blocks: Num }>;
/** stat(2): the device id tells which filesystem a folder is on. */
export type Stat = (p: string) => Promise<{ dev: Num }>;

/** "Internal storage", or the SD card's (or USB drive's) mount name: /run/media/<user>/<name>/... */
function label(path: string): string {
  if (!path.startsWith("/run/media/")) return "Internal storage";
  const parts = path.split("/").filter(Boolean); // ["run", "media", user, name, ...]
  const name = parts[3] ?? parts[parts.length - 1] ?? "";
  return `SD card or drive (${name})`;
}

/** One entry per filesystem (by device id) holding a Steam library folder. */
export async function drives(libraryDirs: string[], statfs: StatFs, stat: Stat): Promise<Drive[]> {
  const out: Drive[] = [];
  const seen = new Set<string>();
  for (const path of libraryDirs) {
    let s;
    try { s = await statfs(path); } catch { continue; }
    let key: string;
    try { key = `dev:${(await stat(path)).dev}`; } catch { key = `path:${path}`; }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, label: label(path), freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) });
  }
  return out;
}
