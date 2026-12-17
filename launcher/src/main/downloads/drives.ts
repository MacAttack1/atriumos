import type { Drive } from "../../shared/types";

type Num = bigint | number;
export type StatFs = (p: string) => Promise<{ bavail: Num; bsize: Num; blocks: Num }>;

function label(path: string): string {
  if (!path.startsWith("/run/media/")) return "Internal storage";
  const last = path.split("/").filter(Boolean).pop() ?? "";
  return `SD card or drive (${last})`;
}

export async function drives(libraryDirs: string[], statfs: StatFs): Promise<Drive[]> {
  const out: Drive[] = [];
  const seen = new Set<string>();
  for (const path of libraryDirs) {
    let s;
    try { s = await statfs(path); } catch { continue; }
    const key = `${s.blocks}:${s.bsize}:${s.bavail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, label: label(path), freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) });
  }
  return out;
}
