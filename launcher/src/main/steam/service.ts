import type { DownloadItem, DownloadsSnapshot, Game, SteamLibraryState } from "../../shared/types";
import { drives, type Stat, type StatFs } from "../downloads/drives";
import { SteamDownloads } from "../downloads/steam";
import { SteamInstaller, type DialogOutcome, type InstallResult } from "./install";
import { libraryFolders, mergeOwned, type FsApi } from "./library";
import { SteamWebLibrary } from "./web";
import { withTimeout } from "../timeout";

/** A manifest read for the install start check gives up after this long (a hung SD card). */
const MANIFEST_READ_TIMEOUT_MS = 10_000;

/** How often the owned list is refreshed in the background, after the first library() of the session. */
export const REFRESH_MS = 30 * 60_000;
/** While a download is active, how often it is checked for having finished. */
export const DOWNLOAD_WATCH_MS = 5_000;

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
  /** The framed flows of the session controller. */
  connectSteamLibrary(openWindow: () => Promise<SignInWindow>): Promise<boolean>;
  showSteamInstallDialog(appId: string, started: () => Promise<boolean>): Promise<DialogOutcome>;
  /** Restarts Steam hidden once no game is running (the session controller). */
  restartSteam(): Promise<void>;
  openSignIn: () => Promise<SignInWindow>;
  web: SteamWebAccess;
  readCache: () => Promise<string | null>;
  writeCache: (text: string) => Promise<void>;
  /** Writes a file, creating its parent folders. */
  writeFile: (path: string, text: string, mode: number) => Promise<void>;
  removeFile: (path: string) => Promise<void>;
  statfs: StatFs;
  stat: Stat;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (h: unknown) => void;
  /** Tells the renderer the library changed in the background. */
  libraryChanged?: () => void;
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
  /** Polls the downloads while one is active, so a finished one updates the library (libraryChanged). */
  private watch: unknown = null;
  private seenDone = new Set<string>();

  constructor(private readonly d: SteamServiceDeps) {
    this.downloadsReader = new SteamDownloads(d.steamRoot, d.fs, d.now);
    this.installer = new SteamInstaller({
      restartSteam: d.restartSteam,
      writeFile: d.writeFile,
      readFile: (p) => withTimeout(d.fs.readFile(p), MANIFEST_READ_TIMEOUT_MS, "manifest read"),
      removeFile: d.removeFile,
      exists: (p) => d.fs.exists(p),
      sleep: d.sleep,
      showDialog: (appId, started) => d.showSteamInstallDialog(appId, started),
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
      void this.pollItems().catch(() => {}); // a download already running at start is watched too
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

  /**
   * One refresh at a time; concurrent callers share it. Never rejects. Sends libraryChanged when the
   * owned list or the session's expired state changed, or always when `announce` (after a sign-in).
   */
  refresh(announce = false): Promise<unknown> {
    if (!this.refreshing) {
      const p: Promise<unknown> = (async () => {
        const web = this.web;
        const before = await this.signature(web);
        await web.refresh();
        if (announce || (await this.signature(web)) !== before) this.changed();
      })()
        .catch((e) => console.error("atrium: Steam owned-games refresh failed", e))
        .finally(() => { if (this.refreshing === p) this.refreshing = null; });
      this.refreshing = p;
    }
    return this.refreshing;
  }

  /**
   * connected: a login cookie exists and the last refresh did not find the session dead.
   * expired: not connected, but an owned list is still cached (the session died or its cookie went
   * away): the library keeps the list and offers Reconnect.
   */
  async state(): Promise<SteamLibraryState> {
    const web = this.web;
    const [cookie, dead, lastSync] = await Promise.all([web.connected(), web.expired(), web.lastSync()]);
    const connected = cookie && !dead;
    return { connected, expired: !connected && lastSync !== null, lastSync };
  }

  /**
   * Shows the Steam web sign-in and resolves as soon as it finished: the owned list is fetched in the
   * background (a refresh started before the sign-in is waited for first) and libraryChanged follows.
   */
  async connect(): Promise<boolean> {
    const ok = await this.d.connectSteamLibrary(this.d.openSignIn);
    if (ok) {
      const pending = this.refreshing;
      void (async () => {
        await pending;
        await this.refresh(true);
      })();
    }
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
    const result = await this.installer.install(game.appId, game.title, await this.installFolder());
    void this.pollItems().catch(() => {}); // starts the download watch
    return result;
  }

  async downloads(): Promise<DownloadsSnapshot> {
    const root = this.d.steamRoot();
    const folders = root ? await libraryFolders(root, this.d.fs) : [];
    return { items: await this.pollItems(), drives: await drives(folders, this.d.statfs, this.d.stat) };
  }

  stop(): void {
    if (this.timer !== null) this.d.clearInterval(this.timer);
    this.timer = null;
    this.stopWatch();
  }

  private async item(appId: string): Promise<DownloadItem | undefined> {
    return (await this.pollItems()).find((i) => i.gameId === `steam:${appId}`);
  }

  /** Every downloads read goes through here: a newly finished download announces itself, and the watch follows activity. */
  private async pollItems(): Promise<DownloadItem[]> {
    const items = await this.downloadsReader.poll();
    let finished = false;
    for (const i of items) {
      if (i.state === "done" && !this.seenDone.has(i.gameId)) { this.seenDone.add(i.gameId); finished = true; }
      if (i.state !== "done") this.seenDone.delete(i.gameId); // downloading again: its next finish counts
    }
    if (finished) this.changed();
    const active = items.some((i) => i.state !== "done" && i.state !== "failed");
    if (active && this.watch === null) {
      this.watch = this.d.setInterval(() => { void this.pollItems().catch((e) => console.error("atrium: download watch failed", e)); }, DOWNLOAD_WATCH_MS);
    } else if (!active) {
      this.stopWatch();
    }
    return items;
  }

  private stopWatch(): void {
    if (this.watch !== null) this.d.clearInterval(this.watch);
    this.watch = null;
  }

  private changed(): void {
    try { this.d.libraryChanged?.(); } catch (e) { console.error("atrium: libraryChanged failed", e); }
  }

  /** What the renderer shows of the owned list: its ids and whether the session expired. */
  private async signature(web: SteamWebLibrary): Promise<string> {
    const [owned, expired] = await Promise.all([web.owned(), web.expired()]);
    return JSON.stringify([owned.map((a) => a.appId), expired]);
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
}
