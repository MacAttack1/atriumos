import { promises as fsp } from "node:fs";
import { Gamescope } from "./gamescope/gamescope";
import { InputPlumber, type BusLike } from "./input/inputplumber";
import type { Runner } from "./exec";
import { SessionController } from "./session/controller";
import { SteamClient, type SpawnDetached } from "./steam/client";
import { findSteamRoot, readInstalledGames } from "./steam/library";
import { SystemControls } from "./system/system";
import { Updates } from "./updates/updates";
import { IPC, type Game, type InputAction, type ReleaseInfo, type SessionState } from "../shared/types";

const RELEASE_FILE = "/usr/share/atriumos/release";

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
}

export interface Wired {
  controller: SessionController;
  /** Call once the window is ready: gamescope init, input intercept, Steam, polling. */
  start(): Promise<void>;
  stop(): void;
}

/** Builds every main-process service and registers all IPC handlers. */
export async function wireServices(win: WindowLike, deps: WireDeps): Promise<Wired> {
  const gamescope = new Gamescope(deps.run, deps.display);
  // Resolved on every use: on a fresh device Steam's folder appears only during the first sign-in.
  const steamRoot = () => findSteamRoot(deps.homedir, deps.exists);
  const steam = new SteamClient({ steamRoot, run: deps.run, spawnDetached: deps.spawnDetached });
  const system = new SystemControls(deps.run);
  const updates = new Updates(deps.run, deps.fetchJson ?? (async () => { throw new Error("no fetch"); }), deps.now ?? Date.now);
  const readGames = deps.readGames ?? ((r: string) => readInstalledGames(r));

  // No InputPlumber (desktop, VM): input stays null and the renderer's Gamepad/keyboard fallback is used.
  let input: InputPlumber | null = null;
  try {
    const ip = new InputPlumber(await deps.createBus());
    if (await ip.connect()) input = ip;
  } catch {
    input = null;
  }

  const windowId = win.getNativeWindowHandle().readUInt32LE(0);
  const controller = new SessionController({
    gamescope, input, steam, windowId, now: deps.now ?? Date.now,
    emit: (s: SessionState) => win.webContents.send(IPC.session, s),
  });

  let lastLibrary: Game[] = [];
  const library = async (): Promise<Game[]> => {
    const root = steamRoot();
    lastLibrary = root ? await readGames(root) : [];
    return lastLibrary;
  };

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
  h(IPC.library, () => library());
  h(IPC.launch, async (_e, gameId: string) => {
    let game = lastLibrary.find((g) => g.id === gameId);
    if (!game) game = (await library()).find((g) => g.id === gameId);
    if (game) await controller.launch(game);
  });
  h(IPC.closeGame, () => controller.closeGame());
  h(IPC.resume, () => controller.resume());
  h(IPC.steamState, () => steam.state());
  h(IPC.connectSteam, () => controller.connectSteam());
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

  const setIv = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearIv = deps.clearInterval ?? ((hd) => clearInterval(hd as ReturnType<typeof setInterval>));
  let timer: unknown = null;
  let unsubscribe: (() => void) | null = null;

  return {
    controller,
    async start() {
      const step = async (name: string, fn: () => Promise<unknown> | unknown) => {
        try { await fn(); } catch (e) { console.error(`atrium: start step "${name}" failed`, e); }
      };
      await step("gamescope.init", () => gamescope.init(windowId));
      await step("input.setMode", () => input?.setMode("all"));
      await step("input.onAction", async () => {
        if (!input) return;
        unsubscribe = await input.onAction((a: InputAction) => {
          // In game (or while it starts) the controller owns the input and the renderer ignores it; a
          // forwarded quick would also close the Quick Menu the overlay just opened.
          const kind = controller.state.kind;
          void controller.onInput(a).catch((e) => console.error("atrium: input handling failed", e));
          if (kind !== "inGame" && kind !== "launching") win.webContents.send(IPC.input, a);
        });
      });
      await step("steam.startHidden", () => steam.startHidden());
      timer = setIv(() => { void controller.tick().catch((e) => console.error("atrium: tick failed", e)); }, controller.pollMs);
    },
    stop() {
      if (timer !== null) clearIv(timer);
      timer = null;
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
