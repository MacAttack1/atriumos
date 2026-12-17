import { promises as fsp } from "node:fs";
import { dirname, join } from "node:path";
import type { Stat, StatFs } from "./downloads/drives";
import { Gamescope } from "./gamescope/gamescope";
import { InputPlumber, type BusLike } from "./input/inputplumber";
import type { Runner } from "./exec";
import { SessionController } from "./session/controller";
import { SteamClient, type SpawnDetached } from "./steam/client";
import { defaultFs, findSteamRoot, readInstalledGames } from "./steam/library";
import { SteamService, type SignInWindow, type SteamWebAccess } from "./steam/service";
import { SystemControls } from "./system/system";
import { Updates } from "./updates/updates";
import { withTimeout } from "./timeout";
import { IPC, type Game, type InputAction, type ReleaseInfo, type SessionState } from "../shared/types";

const RELEASE_FILE = "/usr/share/atriumos/release";
/** Connecting to the system bus and to InputPlumber gives up after this long (hung or still activating). */
const DBUS_CONNECT_TIMEOUT_MS = 5000;

export interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: any[]) => unknown): void;
}
export interface WindowLike {
  webContents: { send(channel: string, ...args: unknown[]): void };
  getNativeWindowHandle(): Buffer;
}
export interface WireDeps {
  ipcMain: IpcMainLike;
  run: Runner;
  display?: string;
  homedir: string;
  exists: (p: string) => boolean;
  spawnDetached: SpawnDetached;
  createBus: () => Promise<BusLike>;
  readGames?: (steamRoot: string) => Promise<Game[]>;
  /** GitHub API reader for the changelog; rejects on any failure. */
  fetchJson?: (url: string) => Promise<unknown>;
  now?: () => number;
  readFile?: (path: string) => Promise<string>;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
  /** The launcher's userData folder; the owned-games cache lives there. Without it the cache is kept in memory. */
  userData?: string;
  /** The Steam web session (partition persist:steam-web). Without it the library is never connected. */
  steamWeb?: SteamWebAccess;
  /** Opens the Steam web sign-in window (webWindow.ts). */
  openSteamWebSignIn?: () => Promise<SignInWindow>;
  statfs?: StatFs;
  stat?: Stat;
  sleep?: (ms: number) => Promise<void>;
  /** Writes a Steam app manifest, creating its parent folder. */
  writeFile?: (path: string, text: string, mode: number) => Promise<void>;
  /** Removes an unused Steam app manifest. */
  removeFile?: (path: string) => Promise<void>;
}

const OWNED_CACHE = "steam-owned.json";

const noSteamWeb: SteamWebAccess = {
  fetchJson: async () => { throw new Error("no Steam web session"); },
  signedIn: async () => false,
  clearStorage: async () => {},
};

/** The owned-games cache: <userData>/steam-owned.json, mode 0600, replaced atomically; in memory without a folder. */
function ownedCache(userData: string | undefined): { read(): Promise<string | null>; write(text: string): Promise<void> } {
  if (!userData) {
    let text: string | null = null;
    return { read: async () => text, write: async (t) => { text = t; } };
  }
  const file = join(userData, OWNED_CACHE);
  return {
    read: () => fsp.readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    }),
    write: async (t) => {
      const tmp = `${file}.tmp`;
      await fsp.writeFile(tmp, t, { mode: 0o600 });
      await fsp.chmod(tmp, 0o600); // an old leftover tmp file keeps its mode otherwise
      await fsp.rename(tmp, file);
    },
  };
}

/** Local file writes are bounded too: a hung SD card must not hang an install forever. */
const FILE_TIMEOUT_MS = 10_000;

async function writeFileWithParents(path: string, text: string, mode: number): Promise<void> {
  await withTimeout(fsp.mkdir(dirname(path), { recursive: true }), FILE_TIMEOUT_MS, "mkdir");
  await withTimeout(fsp.writeFile(path, text, { mode }), FILE_TIMEOUT_MS, "manifest write");
}

const removeFile = (path: string) => withTimeout(fsp.unlink(path), FILE_TIMEOUT_MS, "manifest remove");

export interface Wired {
  controller: SessionController;
  /** Call once the window is ready: gamescope init, polling, Steam, then InputPlumber (bounded by timeouts). */
  start(): Promise<void>;
  stop(): void;
}

/**
 * Builds every main-process service and registers all IPC handlers, without waiting on anything:
 * the renderer can call in at once. D-Bus (InputPlumber) is connected later, in start().
 */
export function wireServices(win: WindowLike, deps: WireDeps): Wired {
  const gamescope = new Gamescope(deps.run, deps.display);
  // Resolved on every use: on a fresh device Steam's folder appears only during the first sign-in.
  const steamRoot = () => findSteamRoot(deps.homedir, deps.exists);
  const steam = new SteamClient({ steamRoot, run: deps.run, spawnDetached: deps.spawnDetached });
  const system = new SystemControls(deps.run);
  const updates = new Updates(deps.run, deps.fetchJson ?? (async () => { throw new Error("no fetch"); }), deps.now ?? Date.now);
  const readGames = deps.readGames ?? ((r: string) => readInstalledGames(r));

  // No InputPlumber (desktop, VM): input stays null and the renderer's Gamepad/keyboard fallback is used.
  // It is connected in start(), so a hung D-Bus never delays the window or the IPC handlers.
  let input: InputPlumber | null = null;

  const windowId = win.getNativeWindowHandle().readUInt32LE(0);
  const controller = new SessionController({
    gamescope, input, steam, windowId, now: deps.now ?? Date.now,
    emit: (s: SessionState) => win.webContents.send(IPC.session, s),
    emitBusy: (b) => win.webContents.send(IPC.busy, b),
  });

  const setIv = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearIv = deps.clearInterval ?? ((hd) => clearInterval(hd as ReturnType<typeof setInterval>));
  const cache = ownedCache(deps.userData);
  const steamLib = new SteamService({
    steamRoot, readGames, fs: defaultFs,
    connectSteamLibrary: (open) => controller.connectSteamLibrary(open),
    showSteamInstallDialog: (appId, started) => controller.showSteamInstallDialog(appId, started),
    restartSteam: () => controller.restartSteam(),
    openSignIn: deps.openSteamWebSignIn ?? (async () => { throw new Error("no Steam web sign-in window"); }),
    web: deps.steamWeb ?? noSteamWeb,
    readCache: cache.read, writeCache: cache.write,
    writeFile: deps.writeFile ?? writeFileWithParents,
    removeFile: deps.removeFile ?? removeFile,
    statfs: deps.statfs ?? ((p: string) => withTimeout(fsp.statfs(p), FILE_TIMEOUT_MS, "statfs")),
    stat: deps.stat ?? ((p: string) => withTimeout(fsp.stat(p), FILE_TIMEOUT_MS, "stat")),
    now: deps.now ?? Date.now,
    sleep: deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))),
    setInterval: setIv, clearInterval: clearIv,
    libraryChanged: () => win.webContents.send(IPC.libraryChanged),
  });

  const readFile = deps.readFile ?? ((p: string) => fsp.readFile(p, "utf8"));
  const release = async (): Promise<ReleaseInfo | null> => {
    try {
      const kv = Object.fromEntries((await readFile(RELEASE_FILE)).split("\n")
        .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/)).filter((m): m is RegExpMatchArray => !!m)
        .map((m) => [m[1], m[2]]));
      return kv.VERSION ? { name: kv.NAME ?? "AtriumOS", version: kv.VERSION } : null;
    } catch {
      return null;
    }
  };

  const h = deps.ipcMain.handle.bind(deps.ipcMain);
  h(IPC.library, () => steamLib.library());
  h(IPC.launch, async (_e, gameId: string) => {
    // A game that is only owned would make Steam show its own install window.
    const game = await steamLib.find(gameId);
    if (game?.installed) await controller.launch(game);
  });
  h(IPC.closeGame, () => controller.closeGame());
  h(IPC.resume, () => controller.resume());
  h(IPC.steamState, () => steam.state());
  h(IPC.connectSteam, () => controller.connectSteam());
  h(IPC.steamLibraryState, () => steamLib.state());
  h(IPC.connectSteamLibrary, () => steamLib.connect());
  h(IPC.disconnectSteamLibrary, () => steamLib.disconnect());
  h(IPC.install, (_e, gameId: string) => steamLib.install(String(gameId)));
  h(IPC.downloads, () => steamLib.downloads());
  h(IPC.system, () => system.status());
  h(IPC.setBrightness, (_e, v: number) => system.setBrightness(v));
  h(IPC.setVolume, (_e, v: number) => system.setVolume(v));
  h(IPC.setMuted, (_e, m: boolean) => system.setMuted(m));
  h(IPC.setWifi, (_e, on: boolean) => system.setWifi(on));
  h(IPC.setBluetooth, (_e, on: boolean) => system.setBluetooth(on));
  h(IPC.setPowerProfile, (_e, p: Parameters<SystemControls["setPowerProfile"]>[0]) => system.setPowerProfile(p));
  h(IPC.release, () => release());
  h(IPC.getSession, () => controller.state);
  h(IPC.quickMenu, (_e, open: boolean) => controller.setModal(open === true));
  h(IPC.updateStatus, () => updates.status());
  h(IPC.checkForUpdates, () => updates.check());
  h(IPC.downloadUpdate, () => updates.download());
  h(IPC.changelog, (_e, from: string, to: string) => updates.changelog(String(from), String(to)));
  h(IPC.restartToUpdate, async () => { await deps.run("systemctl", ["reboot"]); });
  h(IPC.power, (_e, a: Parameters<SystemControls["power"]>[0]) => system.power(a));

  let timer: unknown = null;
  let unsubscribe: (() => void) | null = null;

  return {
    controller,
    async start() {
      const step = async (name: string, fn: () => Promise<unknown> | unknown) => {
        try { await fn(); } catch (e) { console.error(`atrium: start step "${name}" failed`, e); }
      };
      await step("gamescope.init", () => gamescope.init(windowId));
      // Game exits must be detected whatever happens to the input steps below.
      timer = setIv(() => { void controller.tick().catch((e) => console.error("atrium: tick failed", e)); }, controller.pollMs);
      await step("steam.startHidden", () => steam.startHidden());
      await step("input.connect", async () => {
        const bus = await withTimeout(deps.createBus(), DBUS_CONNECT_TIMEOUT_MS, "D-Bus system bus");
        bus.on?.("error", (e: unknown) => console.error("atrium: D-Bus error", e));
        const ip = new InputPlumber(bus);
        if (await withTimeout(ip.connect(), DBUS_CONNECT_TIMEOUT_MS, "InputPlumber connect")) {
          input = ip;
          controller.attachInput(ip);
        }
      });
      await step("input.setMode", () => input?.setMode("all"));
      await step("input.onAction", async () => {
        if (!input) return;
        unsubscribe = await input.onAction((a: InputAction) => {
          // In game (or while it starts) the controller owns the input and the renderer ignores it; a
          // forwarded quick would also close the Quick Menu the overlay just opened.
          // While a Steam window is framed above the launcher, input is for that window (or cancels it),
          // never for the hidden launcher page behind it.
          const kind = controller.state.kind;
          const busy = controller.busy;
          void controller.onInput(a).catch((e) => console.error("atrium: input handling failed", e));
          if (kind !== "inGame" && kind !== "launching" && !busy) win.webContents.send(IPC.input, a);
        }, (k) => {
          void system.volumeKey(k).catch((e) => console.error("atrium: volume key failed", e));
        });
      });
    },
    stop() {
      if (timer !== null) clearIv(timer);
      timer = null;
      steamLib.stop();
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
