import { join } from "node:path";
import type { DownloadItem, DownloadState } from "../../shared/types";
import { libraryFolders, SKIP_APPIDS, SKIP_NAME, type FsApi } from "../steam/library";
import { parseVdf, vdfGet } from "../steam/vdf";

const ACTIVE = 2 | 256 | 512 | 1024 | 1048576;
/** Callers within this long of a read share it (the Downloads tab, a game page and the watch all poll). */
const SHARE_MS = 900;
/** Speed is averaged over the byte changes of about this long. */
const SPEED_WINDOW_MS = 8_000;
/** No byte change for this long: the speed is unknown (stalled), not a stale figure. */
const STALL_MS = 10_000;

interface Sample { bytes: number; at: number }

export class SteamDownloads {
  /** Per download, the times its byte count changed (oldest first). */
  private samples = new Map<string, Sample[]>();
  private totals = new Map<string, number>();
  private done = new Map<string, DownloadItem>();
  private listed = new Set<string>();
  private shared: { at: number; items: Promise<DownloadItem[]> } | null = null;

  constructor(private root: () => string | null, private fs: FsApi, private now: () => number) {}

  /** The current downloads; a read less than 900 ms old (or still running) is shared. */
  poll(): Promise<DownloadItem[]> {
    const at = this.now();
    if (this.shared && at - this.shared.at < SHARE_MS && at >= this.shared.at) return this.shared.items;
    const items = this.read(at);
    const entry = { at, items };
    this.shared = entry;
    items.catch(() => { if (this.shared === entry) this.shared = null; });
    return items;
  }

  /** Bytes per second over the recent byte changes; null when stalled or not yet known. */
  private speed(id: string, bytes: number, at: number): number | null {
    let list = this.samples.get(id);
    const last = list?.[list.length - 1];
    if (!list || !last || bytes < last.bytes) {
      list = [{ bytes, at }]; // first sight, or Steam started over
    } else if (bytes !== last.bytes) {
      list.push({ bytes, at });
    }
    // Keep the newest sample at or before the window's start as the baseline.
    const newest = list[list.length - 1];
    while (list.length > 2 && list[1].at <= newest.at - SPEED_WINDOW_MS) list.shift();
    this.samples.set(id, list);
    if (list.length < 2 || at - newest.at >= STALL_MS) return null;
    const first = list[0];
    return newest.at > first.at ? Math.round(((newest.bytes - first.bytes) * 1000) / (newest.at - first.at)) : null;
  }

  private async read(at: number): Promise<DownloadItem[]> {
    const root = this.root();
    if (!root) return [];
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
            const total = this.totals.get(id) ?? null;
            this.done.set(id, { gameId: id, store: "steam", title: name, state: "done", bytesDone: total ?? 0, bytesTotal: total, bytesPerSec: null });
            this.samples.delete(id);
          }
          continue;
        }
        seen.add(appId);
        const state: DownloadState = (flags & 512) ? "paused" : (flags & (256 | 1024 | 1048576)) ? "downloading" : "queued";
        const bytesDone = Number(vdfGet(s, "BytesDownloaded")) || 0;
        const total = Number(vdfGet(s, "BytesToDownload")) || 0;
        const speed = this.speed(id, bytesDone, at);
        const bytesPerSec = state === "downloading" ? speed : null;
        if (total > 0) this.totals.set(id, total);
        this.done.delete(id);
        this.listed.add(id);
        items.push({ gameId: id, store: "steam", title: name, state, bytesDone, bytesTotal: total > 0 ? total : null, bytesPerSec });
      }
    }
    return [...items, ...this.done.values()];
  }
}
