import type { DownloadItem, DownloadsSnapshot, Game } from "../../shared/types";
import { drives, type StatFs } from "../downloads/drives";
import { SteamDownloads } from "../downloads/steam";
import type { SteamClient } from "./client";
import { SteamInstaller, type InstallResult } from "./install";
import { libraryFolders, mergeOwned, type FsApi } from "./library";
import { SteamWebLibrary } from "./web";

/** How often the owned list is refreshed in the background, after the first library() of the session. */
export const REFRESH_MS = 30 * 60_000;

export interface SignInWindow { windowId: number; done: Promise<boolean>; close(): void }

/** The Steam web session (Electron partition persist:steam-web); faked in tests. */
export interface SteamWebAccess {
  /** Rejects on a non-2xx answer or after the request timeout. */
  fetchJson(url: string): Promise<unknown>;
  /** A steamLoginSecure cookie exists for store.steampowered.com. */
  signedIn(): Promise<boolean>;
  /** Clears the partition's cookies and storage. */
  clearStorage(): Promise<void>;
}

export interface SteamServiceDeps {
  steamRoot: () => string | null;
  readGames: (root: string) => Promise<Game[]>;
  fs: FsApi;
  client: SteamClient;
  /** The framed flows of the session controller. */
  connectSteamLibrary(openWindow: () => Promise<SignInWindow>): Promise<boolean>;
  showSteamInstallDialog(appId: string, started: () => Promise<boolean>): Promise<void>;
  openSignIn: () => Promise<SignInWindow>;
  web: SteamWebAccess;
  readCache: () => Promise<string | null>;
  writeCache: (text: string) => Promise<void>;
  /** Writes a file, creating its parent folders. */
  writeFile: (path: string, text: string, mode: number) => Promise<void>;
  statfs: StatFs;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (h: unknown) => void;
}

/**
 * A download has really begun: Steam has filled in the bytes. The manifest the installer writes
 * already reads as "downloading" (StateFlags 1026) with no bytes, so the state alone says nothing.
 */
function started(item: DownloadItem | undefined): boolean {
  return !!item && ((item.bytesTotal ?? 0) > 0 || item.bytesDone > 0);
}

const isSdCard = (p: string) => p.startsWith("/run/media/");

/** The Steam library (installed + owned), Steam web sign-in, installs and downloads. */
export class SteamService {
  /** Bumped by disconnect: a refresh started before it may no longer write the cache. */
  private epoch = 0;
  private readonly downloadsReader: SteamDownloads;
  private readonly installer: SteamInstaller;
  private lastLibrary: Game[] = [];
  private refreshing: Promise<unknown> | null = null;
  private timer: unknown = null;

  constructor(private readonly d: SteamServiceDeps) {
    this.downloadsReader = new SteamDownloads(d.steamRoot, d.fs, d.now);
    this.installer = new SteamInstaller({
      client: d.client,
      writeFile: d.writeFile,
      exists: (p) => d.fs.exists(p),
      progress: async (appId) => {
        const item = await this.item(appId);
        return item ? { started: started(item) } : null;
      },
      sleep: d.sleep,
      showDialog: (appId) => d.showSteamInstallDialog(appId, async () => started(await this.item(appId))),
    });
  }

  /** The web library for the current epoch; its cache writes are dropped once the epoch has passed. */
  private get web(): SteamWebLibrary {
    const epoch = this.epoch;
    const { d } = this;
    return new SteamWebLibrary({
      fetchJson: (u) => d.web.fetchJson(u), signedIn: () => d.web.signedIn(), readCache: d.readCache, now: d.now,
      writeCache: async (t) => { if (epoch === this.epoch) await d.writeCache(t); },
    });
  }

  /** Installed games plus the cached owned list, at once; the first call also starts background refreshes. */
  async library(): Promise<Game[]> {
    if (this.timer === null) {
      this.timer = this.d.setInterval(() => { void this.refresh(); }, REFRESH_MS);
      void this.refresh();
    }
    const root = this.d.steamRoot();
    const installed = root ? await this.d.readGames(root) : [];
    this.lastLibrary = mergeOwned(installed, await this.web.owned());
    return this.lastLibrary;
  }

  /** The game, from the last library read, re-reading once when it is not there. */
  async find(gameId: string): Promise<Game | undefined> {
    return this.lastLibrary.find((g) => g.id === gameId) ?? (await this.library()).find((g) => g.id === gameId);
  }

  /** One refresh at a time; concurrent callers share it. Never rejects. */
  refresh(): Promise<unknown> {
    if (!this.refreshing) {
      const p: Promise<unknown> = this.web.refresh()
        .catch((e) => console.error("atrium: Steam owned-games refresh failed", e))
        .finally(() => { if (this.refreshing === p) this.refreshing = null; });
      this.refreshing = p;
    }
    return this.refreshing;
  }

  async state(): Promise<{ connected: boolean; lastSync: number | null }> {
    return { connected: await this.web.connected(), lastSync: await this.lastSync() };
  }

  /** Shows the Steam web sign-in; on success the owned list is fetched before this resolves. */
  async connect(): Promise<boolean> {
    const ok = await this.d.connectSteamLibrary(this.d.openSignIn);
    if (ok) await this.refresh();
    return ok;
  }

  async disconnect(): Promise<void> {
    // A refresh still running must not write the owned list back, nor be shared by the next one.
    this.epoch++;
    this.refreshing = null;
    try {
      await this.d.web.clearStorage();
    } finally {
      // The owned list is forgotten even when the session could not be cleared.
      this.lastLibrary = this.lastLibrary.filter((g) => g.installed);
      await this.web.clear();
    }
  }

  async install(gameId: string): Promise<InstallResult> {
    const game = await this.find(String(gameId));
    if (!game || game.store !== "steam") throw new Error(`unknown Steam game: ${JSON.stringify(gameId)}`);
    if (game.installed) throw new Error(`${game.id} is already installed`);
    const pending = await this.item(game.appId);
    if (pending && pending.state !== "done") return "alreadyQueued"; // its manifest may be in another folder
    return this.installer.install(game.appId, game.title, await this.installFolder());
  }

  async downloads(): Promise<DownloadsSnapshot> {
    const root = this.d.steamRoot();
    const folders = root ? await libraryFolders(root, this.d.fs) : [];
    return { items: await this.downloadsReader.poll(), drives: await drives(folders, this.d.statfs) };
  }

  stop(): void {
    if (this.timer !== null) this.d.clearInterval(this.timer);
    this.timer = null;
  }

  private async item(appId: string): Promise<DownloadItem | undefined> {
    return (await this.downloadsReader.poll()).find((i) => i.gameId === `steam:${appId}`);
  }

  /**
   * The internal library folder with the most free space; SD cards only when there is no internal
   * folder. A folder whose free space can't be read ranks last.
   */
  private async installFolder(): Promise<string> {
    const root = this.d.steamRoot();
    if (!root) throw new Error("Steam is not installed");
    const folders = await libraryFolders(root, this.d.fs);
    const internal = folders.filter((p) => !isSdCard(p));
    const candidates = internal.length ? internal : folders;
    let best = candidates[0];
    let bestFree = -1;
    for (const p of candidates) {
      let free: number;
      try {
        const s = await this.d.statfs(p);
        free = Number(s.bavail) * Number(s.bsize);
      } catch { continue; }
      if (free > bestFree) { best = p; bestFree = free; }
    }
    return best;
  }

  private async lastSync(): Promise<number | null> {
    try {
      const parsed: unknown = JSON.parse((await this.d.readCache()) ?? "null");
      if (typeof parsed !== "object" || parsed === null) return null;
      const { fetchedAt, apps } = parsed as { fetchedAt?: unknown; apps?: unknown };
      // A cleared cache (disconnect) keeps no apps: that is "never synced".
      return typeof fetchedAt === "number" && Array.isArray(apps) && apps.length > 0 ? fetchedAt : null;
    } catch {
      return null;
    }
  }
}
