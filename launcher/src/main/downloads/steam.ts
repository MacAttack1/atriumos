import { join } from "node:path";
import type { DownloadItem, DownloadState } from "../../shared/types";
import { libraryFolders, SKIP_APPIDS, SKIP_NAME, type FsApi } from "../steam/library";
import { parseVdf, vdfGet } from "../steam/vdf";

const ACTIVE = 2 | 256 | 512 | 1024 | 1048576;

export class SteamDownloads {
  private last = new Map<string, { bytes: number; at: number; total: number | null }>();
  private done = new Map<string, DownloadItem>();
  private listed = new Set<string>();

  constructor(private root: () => string | null, private fs: FsApi, private now: () => number) {}

  async poll(): Promise<DownloadItem[]> {
    const root = this.root();
    if (!root) return [];
    const at = this.now();
    const items: DownloadItem[] = [];
    const seen = new Set<string>();
    for (const folder of await libraryFolders(root, this.fs)) {
      const apps = join(folder, "steamapps");
      let files: string[];
      try { files = await this.fs.readdir(apps); } catch { continue; }
      for (const f of files.filter((n) => /^appmanifest_.*\.acf$/.test(n)).sort()) {
        let s;
        try { s = vdfGet(parseVdf(await this.fs.readFile(join(apps, f))), "AppState"); } catch { continue; }
        if (!s || typeof s === "string") continue;
        const appId = vdfGet(s, "appid");
        const name = vdfGet(s, "name");
        if (typeof appId !== "string" || !/^\d+$/.test(appId) || typeof name !== "string" || !name) continue;
        if (SKIP_APPIDS.has(appId) || SKIP_NAME.test(name) || seen.has(appId)) continue;
        const flags = Number(vdfGet(s, "StateFlags"));
        if (!Number.isFinite(flags)) continue;
        const id = `steam:${appId}`;
        const installed = (flags & 4) !== 0;
        if (installed && (flags & ACTIVE) === 0) {
          if (this.listed.has(id) && !this.done.has(id)) {
            this.done.set(id, { gameId: id, store: "steam", title: name, state: "done", bytesDone: this.last.get(id)?.total ?? 0, bytesTotal: this.last.get(id)?.total ?? null, bytesPerSec: null });
          }
          continue;
        }
        seen.add(appId);
        const state: DownloadState = (flags & 512) ? "paused" : (flags & (256 | 1024 | 1048576)) ? "downloading" : "queued";
        const bytesDone = Number(vdfGet(s, "BytesDownloaded")) || 0;
        const total = Number(vdfGet(s, "BytesToDownload")) || 0;
        const prev = this.last.get(id);
        let bytesPerSec: number | null = null;
        if (prev && at > prev.at && bytesDone >= prev.bytes) bytesPerSec = Math.round(((bytesDone - prev.bytes) * 1000) / (at - prev.at));
        this.last.set(id, { bytes: bytesDone, at, total: total > 0 ? total : this.last.get(id)?.total ?? null });
        this.done.delete(id);
        this.listed.add(id);
        items.push({ gameId: id, store: "steam", title: name, state, bytesDone, bytesTotal: total > 0 ? total : null, bytesPerSec });
      }
    }
    return [...items, ...this.done.values()];
  }
}
