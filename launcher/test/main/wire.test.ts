import { describe, it, expect, vi, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { wireServices, type WireDeps } from "../../src/main/wire";
import { IPC, type Game } from "../../src/shared/types";

const game = (id: string): Game => ({ id: "steam:" + id, store: "steam", appId: id, title: id, installed: true, art: { portrait: "", hero: "" } });

function mk(over: Partial<WireDeps> = {}, steamRoot = true) {
  const handlers = new Map<string, (...a: any[]) => any>();
  const sent: Array<[string, unknown]> = [];
  const buf = Buffer.alloc(4); buf.writeUInt32LE(77);
  const win = { webContents: { send: (c: string, v: unknown) => sent.push([c, v]) }, getNativeWindowHandle: () => buf };
  const calls: string[][] = [];
  const run = vi.fn(async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return { code: 1, stdout: "", stderr: "" }; });
  const spawn = vi.fn();
  const deps: WireDeps = {
    ipcMain: { handle: (c, f) => { handlers.set(c, f); } }, run, homedir: "/home/u",
    exists: (p) => steamRoot && p === "/home/u/.local/share/Steam", spawnDetached: spawn,
    createBus: async () => { throw new Error("no dbus"); },
    readGames: async () => [game("620"), game("10")],
    setInterval: vi.fn(() => 1), clearInterval: vi.fn(), ...over,
  };
  return { handlers, sent, win, deps, calls, spawn };
}

describe("wireServices", () => {
  it("registers a handler for every channel the preload invokes", async () => {
    const m = mk(); await wireServices(m.win, m.deps);
    const src = readFileSync(new URL("../../src/main/preload.ts", import.meta.url), "utf8");
    const invoked = [...src.matchAll(/ipcRenderer\.invoke\(CH\.(\w+)/g)].map((x) => x[1]);
    expect(invoked.length).toBeGreaterThan(10);
    for (const ch of invoked) expect(m.handlers.has(ch), ch).toBe(true);
    for (const ch of Object.values(IPC)) {
      if (ch === "input" || ch === "session" || ch === "libraryChanged" || ch === "busy") continue; // main -> renderer events
      expect(m.handlers.has(ch), ch).toBe(true);
    }
  });

  it("release reads NAME/VERSION from the release file, null when missing", async () => {
    const reads: string[] = [];
    const m = mk({ readFile: async (p: string) => { reads.push(p); return "NAME=AtriumOS\nVERSION=0.1.0\n"; } });
    await wireServices(m.win, m.deps);
    expect(await m.handlers.get("release")!({})).toEqual({ name: "AtriumOS", version: "0.1.0" });
    expect(reads).toEqual(["/usr/share/atriumos/release"]);
    const m2 = mk({ readFile: async () => { throw new Error("ENOENT"); } });
    await wireServices(m2.win, m2.deps);
    expect(await m2.handlers.get("release")!({})).toBeNull();
  });

  it("getSession returns the controller state; quickMenu sets the overlay modal flag", async () => {
    const m = mk(); const w = await wireServices(m.win, m.deps);
    expect(await m.handlers.get("getSession")!({})).toEqual({ kind: "home" });
    w.controller.state = { kind: "overlay", gameId: "steam:620" };
    expect(await m.handlers.get("getSession")!({})).toEqual({ kind: "overlay", gameId: "steam:620" });
    await m.handlers.get("quickMenu")!({}, true);
    await w.controller.onInput("back");
    expect(w.controller.state.kind).toBe("overlay");
    await m.handlers.get("quickMenu")!({}, false);
    await w.controller.onInput("back");
    expect(w.controller.state.kind).toBe("inGame");
  });

  it("update channels run atrium-update, read the changelog, and restart with systemctl reboot", async () => {
    const fetchJson = vi.fn(async () => ({ commits: [{ sha: "abcdef0123", commit: { message: "x\ny", author: { date: "d" } } }] }));
    const m = mk({ fetchJson });
    await wireServices(m.win, m.deps);
    expect((await m.handlers.get("checkForUpdates")!({})).kind).toBe("error"); // fake runner exits 1
    await m.handlers.get("downloadUpdate")!({});
    await m.handlers.get("updateStatus")!({});
    expect(m.calls).toEqual(expect.arrayContaining([["atrium-update", "check"], ["atrium-update", "download"], ["atrium-update", "status"]]));
    expect(await m.handlers.get("changelog")!({}, "a1", "b2")).toEqual([{ sha: "abcdef0", title: "x", date: "d" }]);
    expect(fetchJson).toHaveBeenCalledWith("https://api.github.com/repos/MacAttack1/atriumos/compare/a1...b2");
    await m.handlers.get("restartToUpdate")!({});
    expect(m.calls).toContainEqual(["systemctl", "reboot"]);
  });

  it("library is empty without a Steam root", async () => {
    const m = mk({}, false); await wireServices(m.win, m.deps);
    expect(await m.handlers.get("library")!({})).toEqual([]);
  });

  it("launch looks the game up (re-reading if missing) and forwards session state", async () => {
    const m = mk(); const w = await wireServices(m.win, m.deps);
    await m.handlers.get("launch")!({}, "steam:620");
    expect(m.spawn).toHaveBeenCalledWith("steam", ["-silent", "steam://rungameid/620"]);
    expect(m.sent[0][0]).toBe("session");
    expect(w.controller.state.kind).toBe("launching");
  });

  it("unknown game launches nothing", async () => {
    const m = mk(); await wireServices(m.win, m.deps);
    await m.handlers.get("launch")!({}, "steam:999");
    expect(m.spawn).not.toHaveBeenCalled();
  });

  it("start inits gamescope and polls at pollMs; no input without InputPlumber", async () => {
    const m = mk(); const w = await wireServices(m.win, m.deps);
    await w.start();
    expect(m.calls.some((c) => c.includes("STEAM_GAME") && c.includes("77"))).toBe(true);
    expect(m.deps.setInterval).toHaveBeenCalledWith(expect.any(Function), 1000);
    w.stop(); expect(m.deps.clearInterval).toHaveBeenCalled();
  });

  it("a failing start step is logged and polling still starts", async () => {
    const m = mk({ run: vi.fn(async () => { throw new Error("boom"); }) as never });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = await wireServices(m.win, m.deps);
    await w.start();
    expect(err).toHaveBeenCalled();
    expect(m.deps.setInterval).toHaveBeenCalledWith(expect.any(Function), 1000);
    err.mockRestore();
  });

  it("forwards InputPlumber actions to the controller and the renderer", async () => {
    const handlers: Array<(e: string, v: number) => void> = [];
    const iface = { on: (_s: string, cb: any) => handlers.push(cb) };
    const props = { Get: async () => ({ value: ["/t1"] }), Set: async () => {} };
    const bus = { getProxyObject: async (_s: string, p: string) => ({
      nodes: ["/org/shadowblip/InputPlumber/CompositeDevice0"],
      getInterface: (n: string) => (n.endsWith("Properties") ? props : n.endsWith("DBusDevice") ? iface : { SetInterceptActivation: async () => {} }) }) };
    const m = mk({ createBus: async () => bus as never }); const w = await wireServices(m.win, m.deps);
    await w.start();
    handlers[0]("ui_up", 1);
    expect(m.sent).toContainEqual(["input", "up"]);
  });

  it("the hardware volume buttons change the volume and are not sent to the renderer", async () => {
    const handlers: Array<(e: string, v: number) => void> = [];
    const iface = { on: (_s: string, cb: any) => handlers.push(cb) };
    const props = { Get: async () => ({ value: ["/t1"] }), Set: async () => {} };
    const bus = { getProxyObject: async (_s: string, _p: string) => ({
      nodes: ["/org/shadowblip/InputPlumber/CompositeDevice0"],
      getInterface: (n: string) => (n.endsWith("Properties") ? props : n.endsWith("DBusDevice") ? iface
        : { SetInterceptActivation: async () => {}, LoadProfileFromYaml: async () => {} }) }) };
    const m = mk({ createBus: async () => bus as never }); const w = await wireServices(m.win, m.deps);
    await w.start();
    handlers[0]("ui_volume_up", 1);
    await new Promise((r) => setTimeout(r, 0));
    expect(m.calls).toContainEqual(["wpctl", "set-volume", "-l", "1.0", "@DEFAULT_AUDIO_SINK@", "5%+"]);
    expect(m.sent.filter((x: unknown[]) => x[0] === "input")).toEqual([]);
  });

  it("in game, input the controller acts on is not also sent to the renderer (quick would close the menu it opens)", async () => {
    const handlers: Array<(e: string, v: number) => void> = [];
    const iface = { on: (_s: string, cb: any) => handlers.push(cb) };
    const props = { Get: async () => ({ value: ["/t1"] }), Set: async () => {} };
    const bus = { getProxyObject: async (_s: string, _p: string) => ({
      nodes: ["/org/shadowblip/InputPlumber/CompositeDevice0"],
      getInterface: (n: string) => (n.endsWith("Properties") ? props : n.endsWith("DBusDevice") ? iface : { SetInterceptActivation: async () => {} }) }) };
    const m = mk({ createBus: async () => bus as never }); const w = await wireServices(m.win, m.deps);
    await w.start();
    w.controller.state = { kind: "inGame", gameId: "steam:620" };
    m.sent.length = 0;
    handlers[0]("ui_quick", 1);
    await new Promise((r) => setTimeout(r, 0));
    expect(m.sent).toContainEqual(["session", { kind: "overlay", gameId: "steam:620", quick: true }]);
    expect(m.sent.filter(([c]) => c === "input")).toEqual([]);
    w.stop();
  });
});

describe("wireServices: Steam installed after the launcher started (fresh device)", () => {
  const SIGNED_IN = '"users"\n{\n\t"76561198000000000"\n\t{\n\t\t"AccountName"\t"x"\n\t}\n}\n';
  let home: string;
  afterEach(() => { vi.useRealTimers(); if (home) rmSync(home, { recursive: true, force: true }); });

  const signIn = () => {
    mkdirSync(join(home, ".local/share/Steam/config"), { recursive: true });
    writeFileSync(join(home, ".local/share/Steam/config/loginusers.vdf"), SIGNED_IN);
  };
  // `which steam` succeeds; gamescope lists window 5 whose class is steam.
  const run = vi.fn(async (cmd: string, args: string[]) => {
    if (cmd === "which") return { code: 0, stdout: "/usr/bin/steam\n", stderr: "" };
    if (args.includes("GAMESCOPE_FOCUSABLE_WINDOWS")) return { code: 0, stdout: "GAMESCOPE_FOCUSABLE_WINDOWS(CARDINAL) = 5\n", stderr: "" };
    if (args.includes("WM_CLASS")) return { code: 0, stdout: 'WM_CLASS(STRING) = "steamwebhelper", "steam"\n', stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  });

  it("steamState and library see a Steam root created after start", async () => {
    home = mkdtempSync(join(tmpdir(), "wire-home-"));
    const readGames = vi.fn(async () => [game("620")]);
    const m = mk({ homedir: home, exists: existsSync, readGames, run: run as never });
    await wireServices(m.win, m.deps);
    expect((await m.handlers.get("steamState")!({})).signedIn).toBe(false);
    expect(await m.handlers.get("library")!({})).toEqual([]);
    signIn();
    expect((await m.handlers.get("steamState")!({})).signedIn).toBe(true);
    expect(await m.handlers.get("library")!({})).toEqual([game("620")]);
    expect(readGames).toHaveBeenCalledWith(join(home, ".local/share/Steam"));
  });

  it("connectSteam finishes when Steam is first installed and signed in during the poll", async () => {
    home = mkdtempSync(join(tmpdir(), "wire-home-"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const m = mk({ homedir: home, exists: existsSync, run: run as never });
    await wireServices(m.win, m.deps);
    let done = false;
    const p = Promise.resolve(m.handlers.get("connectSteam")!({})).then(() => { done = true; });
    // Real I/O (reading /proc and the home folder) runs between fake-timer steps.
    // setInterval is not faked, so it gives a real pause.
    const settle = () => new Promise<void>((r) => { const h = setInterval(() => { clearInterval(h); r(); }, 30); });
    for (let i = 0; i < 5; i++) { await vi.advanceTimersByTimeAsync(2000); await settle(); }
    expect(done).toBe(false);
    signIn();
    for (let i = 0; i < 5 && !done; i++) { await vi.advanceTimersByTimeAsync(2000); await settle(); }
    await p;
    expect(done).toBe(true);
    expect(m.spawn).toHaveBeenCalledWith("steam", ["-silent"]);
  });
});

describe("wireServices: a hung or broken D-Bus never blocks the launcher (I5)", () => {
  afterEach(() => vi.useRealTimers());
  const never = <T,>() => new Promise<T>(() => {});
  // Only setTimeout is faked: start() also does real I/O (Steam state from /proc), given real pauses here.
  const fakeTimeouts = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const pause = () => new Promise<void>((r) => { const h = setInterval(() => { clearInterval(h); r(); }, 30); });
  const runFor = async (ms: number) => { for (let t = 0; t < ms; t += 500) { await pause(); await vi.advanceTimersByTimeAsync(500); } };

  it("IPC handlers exist as soon as wireServices returns, before any D-Bus answer", () => {
    const m = mk({ createBus: () => never() });
    void wireServices(m.win, m.deps);
    expect(m.handlers.has("library")).toBe(true);
    expect(m.handlers.has("getSession")).toBe(true);
  });

  it("start installs the session tick before input setup, and a bus that never connects times out after 5 s", async () => {
    fakeTimeouts();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = mk({ createBus: () => never() });
    const w = await wireServices(m.win, m.deps);
    let started = false;
    const p = w.start().then(() => { started = true; });
    await pause();
    expect(m.deps.setInterval).toHaveBeenCalledWith(expect.any(Function), 1000);
    expect(started).toBe(false);
    await runFor(6000);
    await p;
    expect(started).toBe(true);
    err.mockRestore();
  });

  it("InputPlumber that never answers its introspection times out after 5 s", async () => {
    fakeTimeouts();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const bus = { getProxyObject: () => never() };
    const m = mk({ createBus: async () => bus as never });
    const w = await wireServices(m.win, m.deps);
    let started = false;
    const p = w.start().then(() => { started = true; });
    await runFor(6000);
    await p;
    expect(started).toBe(true);
    err.mockRestore();
  });

  it("a bus 'error' (dbus-broker restarted) is logged instead of crashing the main process", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const bus = Object.assign(new EventEmitter(), { getProxyObject: async () => { throw new Error("no InputPlumber"); } });
    const m = mk({ createBus: async () => bus as never });
    const w = await wireServices(m.win, m.deps);
    await w.start();
    expect(() => bus.emit("error", new Error("connection closed"))).not.toThrow();
    expect(err).toHaveBeenCalledWith("atrium: D-Bus error", expect.any(Error));
    err.mockRestore();
  });
});

describe("wireServices: Steam library, installs and downloads", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const tmp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
  /** fetchedAt is in ms, like Date.now(). */
  const FETCHED = 1_765_000_000_000;
  const CACHE = JSON.stringify({ version: 1, fetchedAt: FETCHED, apps: [{ appId: "400", name: "Portal" }, { appId: "620", name: "Portal 2" }] });
  const web = (over: Partial<NonNullable<WireDeps["steamWeb"]>> = {}) => ({
    fetchJson: vi.fn(() => new Promise<unknown>(() => {})), signedIn: vi.fn(async () => true), clearStorage: vi.fn(async () => {}), ...over,
  });
  const userDataWithCache = () => { const d = tmp("wire-ud-"); writeFileSync(join(d, "steam-owned.json"), CACHE); return d; };
  /** A Steam root with an internal library folder and the given extra folders in libraryfolders.vdf. */
  const steamHome = (extra: string[] = []) => {
    const home = tmp("wire-steam-");
    const root = join(home, ".local/share/Steam");
    mkdirSync(join(root, "steamapps"), { recursive: true });
    const entries = [root, ...extra].map((p, i) => `\t"${i}"\n\t{\n\t\t"path"\t\t"${p}"\n\t}\n`).join("");
    writeFileSync(join(root, "steamapps/libraryfolders.vdf"), `"libraryfolders"\n{\n${entries}}\n`);
    return { home, root };
  };

  it("registers the new channels", async () => {
    const m = mk(); wireServices(m.win, m.deps);
    const src = readFileSync(new URL("../../src/main/preload.ts", import.meta.url), "utf8");
    for (const ch of ["steamLibraryState", "connectSteamLibrary", "disconnectSteamLibrary", "install", "downloads"]) {
      expect((IPC as Record<string, string>)[ch], ch).toBe(ch);
      expect(m.handlers.has(ch), ch).toBe(true);
      expect(src, ch).toContain(`ipcRenderer.invoke(CH.${ch}`);
    }
  });

  it("library includes cached owned games", async () => {
    const w = web();
    const m = mk({ userData: userDataWithCache(), steamWeb: w });
    wireServices(m.win, m.deps);
    // The background refresh never answers (fetchJson hangs); library still returns at once.
    const lib: Game[] = await m.handlers.get("library")!({});
    expect(lib.map((g) => [g.id, g.installed])).toEqual([["steam:620", true], ["steam:10", true], ["steam:400", false]]);
    await new Promise((r) => setTimeout(r, 0));
    expect(w.fetchJson).toHaveBeenCalledTimes(1); // first library() of the session starts one refresh
    await m.handlers.get("library")!({});
    expect(w.fetchJson).toHaveBeenCalledTimes(1); // coalesced, and only the first call starts one
    expect(m.deps.setInterval).toHaveBeenCalledWith(expect.any(Function), 30 * 60_000);
    expect(await m.handlers.get("steamLibraryState")!({})).toEqual({ connected: true, expired: false, lastSync: FETCHED });
  });

  it("an expired web session keeps the owned list and reports it expired, not connected", async () => {
    const ud = userDataWithCache();
    const fetchJson = vi.fn(async () => ({ rgOwnedApps: [] })); // the cookie is there, the session is dead
    const m = mk({ userData: ud, steamWeb: web({ fetchJson }) });
    wireServices(m.win, m.deps);
    await m.handlers.get("library")!({});
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalled());
    await vi.waitFor(async () => expect(await m.handlers.get("steamLibraryState")!({})).toEqual({ connected: false, expired: true, lastSync: FETCHED }));
    expect((await m.handlers.get("library")!({})).map((g: Game) => g.id)).toEqual(["steam:620", "steam:10", "steam:400"]);
  });

  it("the background refresh fills the cache with mode 0600", async () => {
    const ud = tmp("wire-ud-");
    const fetchJson = vi.fn(async (url: string) => url.includes("userdata")
      ? { rgOwnedApps: [400] }
      : { response: { store_items: [{ appid: 400, type: 0, name: "Portal" }] } });
    const m = mk({ userData: ud, steamWeb: web({ fetchJson }) });
    wireServices(m.win, m.deps);
    expect((await m.handlers.get("library")!({})).map((g: Game) => g.id)).toEqual(["steam:620", "steam:10"]);
    await vi.waitFor(() => expect(existsSync(join(ud, "steam-owned.json"))).toBe(true));
    const { statSync } = await import("node:fs");
    expect(statSync(join(ud, "steam-owned.json")).mode & 0o777).toBe(0o600);
    expect((await m.handlers.get("library")!({})).map((g: Game) => g.id)).toEqual(["steam:620", "steam:10", "steam:400"]);
  });

  it("install looks the game up and calls the installer", async () => {
    const internal2 = tmp("wire-lib2-");
    const { home, root } = steamHome([internal2, "/run/media/deck/sd"]);
    const free: Record<string, number> = { [root]: 10, [internal2]: 20, "/run/media/deck/sd": 99 };
    const statfs = vi.fn(async (p: string) => ({ bavail: free[p], bsize: 4096, blocks: free[p] * 10 + 1 }));
    // Steam picks the manifest up at once and fills in the size.
    const writeFile = async (p: string, text: string, mode: number) => {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text.replace('"BytesToDownload"\t\t"0"', '"BytesToDownload"\t\t"1000"'), { mode });
    };
    const m = mk({ homedir: home, exists: existsSync, userData: userDataWithCache(), steamWeb: web(), statfs, sleep: async () => {}, writeFile });
    wireServices(m.win, m.deps);
    expect(await m.handlers.get("install")!({}, "steam:400")).toBe("queued");
    const written = readFileSync(join(internal2, "steamapps/appmanifest_400.acf"), "utf8");
    expect(written).toContain('"name"\t\t"Portal"');
    expect(existsSync(join(root, "steamapps/appmanifest_400.acf"))).toBe(false);
    await expect(m.handlers.get("install")!({}, "steam:999")).rejects.toThrow();
    await expect(m.handlers.get("install")!({}, "epic:400")).rejects.toThrow();
  });

  it("install shows Steam's install dialog when no download starts; a cancelled dialog leaves no manifest", async () => {
    const { home, root } = steamHome();
    // gamescope lists window 5, whose class is steam; Steam is not installed, so restarts do nothing.
    const run = vi.fn(async (cmd: string, args: string[]) => {
      if (cmd === "which") return { code: 1, stdout: "", stderr: "" };
      if (args.includes("GAMESCOPE_FOCUSABLE_WINDOWS")) return { code: 0, stdout: "GAMESCOPE_FOCUSABLE_WINDOWS(CARDINAL) = 5\n", stderr: "" };
      if (args.includes("WM_CLASS")) return { code: 0, stdout: 'WM_CLASS(STRING) = "steamwebhelper", "steam"\n', stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });
    const m = mk({ homedir: home, exists: existsSync, userData: userDataWithCache(), steamWeb: web(), run: run as never,
      statfs: async () => ({ bavail: 1, bsize: 1, blocks: 1 }), sleep: async () => {} });
    const w = wireServices(m.win, m.deps);
    const p = m.handlers.get("install")!({}, "steam:400");
    // The manifest stays as written (no bytes): the dialog opens and is framed above the launcher.
    await vi.waitFor(() => expect(m.spawn).toHaveBeenCalledWith("steam", ["steam://install/400"]));
    await vi.waitFor(() => expect(run.mock.calls.some(([, a]) => a.includes("GAMESCOPECTRL_BASELAYER_WINDOW") && a.includes("5"))).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(existsSync(join(root, "steamapps/appmanifest_400.acf"))).toBe(true);
    await w.controller.onInput("home"); // Guide closes the dialog
    // Nothing started: the manifest we wrote is removed again, so Downloads shows no ghost and Install works again.
    expect(await p).toBe("notStarted");
    expect(existsSync(join(root, "steamapps/appmanifest_400.acf"))).toBe(false);
  });

  it("launch ignores a game that is owned but not installed", async () => {
    const m = mk({ userData: userDataWithCache(), steamWeb: web() });
    wireServices(m.win, m.deps);
    await m.handlers.get("launch")!({}, "steam:400");
    expect(m.spawn).not.toHaveBeenCalled();
  });

  it("install uses an SD card only when there is no internal folder", async () => {
    const { home, root } = steamHome();
    writeFileSync(join(root, "steamapps/libraryfolders.vdf"), `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"/run/media/deck/sd"\n\t}\n}\n`);
    const writes: string[] = [];
    // The card is not really there: the write records the path and stops the install.
    const writeFile = async (p: string) => { writes.push(p); throw new Error("stop"); };
    const m = mk({ homedir: home, exists: existsSync, userData: userDataWithCache(), steamWeb: web(),
      statfs: async () => ({ bavail: 1, bsize: 1, blocks: 1 }), sleep: async () => {}, writeFile });
    wireServices(m.win, m.deps);
    await expect(m.handlers.get("install")!({}, "steam:400")).rejects.toThrow("stop");
    expect(writes[0]).toBe("/run/media/deck/sd/steamapps/appmanifest_400.acf");
  });

  it("downloads returns Steam items and drives", async () => {
    const { home, root } = steamHome();
    writeFileSync(join(root, "steamapps/appmanifest_70.acf"),
      '"AppState"\n{\n"appid" "70"\n"name" "Half-Life"\n"StateFlags" "1026"\n"BytesDownloaded" "500"\n"BytesToDownload" "2000"\n}\n');
    const statfs = vi.fn(async () => ({ bavail: 100, bsize: 4096, blocks: 1000 }));
    const m = mk({ homedir: home, exists: existsSync, statfs });
    wireServices(m.win, m.deps);
    expect(await m.handlers.get("downloads")!({})).toEqual({
      items: [{ gameId: "steam:70", store: "steam", title: "Half-Life", state: "downloading", bytesDone: 500, bytesTotal: 2000, bytesPerSec: null }],
      drives: [{ path: root, label: "Internal storage", freeBytes: 409600, totalBytes: 4096000 }],
    });
  });

  it("disconnectSteamLibrary clears the session and the cache", async () => {
    const w = web();
    const ud = userDataWithCache();
    const m = mk({ userData: ud, steamWeb: w });
    wireServices(m.win, m.deps);
    await m.handlers.get("disconnectSteamLibrary")!({});
    expect(w.clearStorage).toHaveBeenCalled();
    expect(JSON.parse(readFileSync(join(ud, "steam-owned.json"), "utf8")).apps).toEqual([]);
    expect((await m.handlers.get("library")!({})).map((g: Game) => g.id)).toEqual(["steam:620", "steam:10"]);
    vi.mocked(w.signedIn).mockResolvedValue(false);
    expect(await m.handlers.get("steamLibraryState")!({})).toEqual({ connected: false, expired: false, lastSync: null });
  });

  it("disconnectSteamLibrary clears the cache even when the session can't be cleared", async () => {
    const ud = userDataWithCache();
    const m = mk({ userData: ud, steamWeb: web({ clearStorage: vi.fn(async () => { throw new Error("busy"); }) }) });
    wireServices(m.win, m.deps);
    await expect(m.handlers.get("disconnectSteamLibrary")!({})).rejects.toThrow("busy");
    expect(JSON.parse(readFileSync(join(ud, "steam-owned.json"), "utf8")).apps).toEqual([]);
  });

  it("connectSteamLibrary opens the sign-in window; input is not sent to the renderer while it is open", async () => {
    const handlers: Array<(e: string, v: number) => void> = [];
    const iface = { on: (_s: string, cb: any) => handlers.push(cb) };
    const props = { Get: async () => ({ value: ["/t1"] }), Set: async () => {} };
    const bus = { getProxyObject: async (_s: string, _p: string) => ({
      nodes: ["/org/shadowblip/InputPlumber/CompositeDevice0"],
      getInterface: (n: string) => (n.endsWith("Properties") ? props : n.endsWith("DBusDevice") ? iface : { SetInterceptActivation: async () => {} }) }) };
    let finish: (v: boolean) => void = () => {};
    const close = vi.fn(() => finish(false));
    const openSteamWebSignIn = vi.fn(async () => ({ windowId: 9, done: new Promise<boolean>((r) => { finish = r; }), close }));
    const m = mk({ createBus: async () => bus as never, openSteamWebSignIn, steamWeb: web() });
    const w = wireServices(m.win, m.deps);
    await w.start();
    const p = m.handlers.get("connectSteamLibrary")!({});
    // The window is open once gamescope has been told to show it.
    await vi.waitFor(() => expect(m.calls.some((c) => c.includes("GAMESCOPECTRL_BASELAYER_WINDOW") && c.includes("9"))).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(openSteamWebSignIn).toHaveBeenCalledTimes(1);
    expect(w.controller.busy).toBe(true);
    m.sent.length = 0;
    handlers[0]("ui_down", 1);
    handlers[0]("ui_back", 1); // Back closes the window
    expect(await p).toBe(false);
    expect(close).toHaveBeenCalled();
    expect(m.sent.filter(([c]) => c === "input")).toEqual([]);
    expect(w.controller.busy).toBe(false);
    handlers[0]("ui_down", 1);
    expect(m.sent).toContainEqual(["input", "down"]);
    w.stop();
  });
});

describe("wireServices: main -> renderer events for the Steam library (findings 5, 6)", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const tmp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
  const tick = (ms = 20) => new Promise<"pending">((r) => setTimeout(() => r("pending"), ms));
  const signInWindow = () => {
    let finish: (v: boolean) => void = () => {};
    const close = vi.fn(() => finish(false));
    const open = vi.fn(async () => ({ windowId: 9, done: new Promise<boolean>((r) => { finish = r; }), close }));
    return { open, finish: (v: boolean) => finish(v) };
  };

  it("the preload subscribes to libraryChanged and busy, each returning an unsubscribe", () => {
    const src = readFileSync(new URL("../../src/main/preload.ts", import.meta.url), "utf8");
    expect(IPC.libraryChanged).toBe("libraryChanged");
    expect(IPC.busy).toBe("busy");
    expect(src).toMatch(/onLibraryChanged: \(cb\) => \{[\s\S]*?ipcRenderer\.on\(CH\.libraryChanged[\s\S]*?removeListener\(CH\.libraryChanged/);
    expect(src).toMatch(/onBusy: \(cb\) => \{[\s\S]*?ipcRenderer\.on\(CH\.busy[\s\S]*?removeListener\(CH\.busy/);
  });

  it("connectSteamLibrary resolves as soon as the sign-in succeeds; the owned list loads in the background and libraryChanged follows", async () => {
    let answer: (v: unknown) => void = () => {};
    const fetchJson = vi.fn((url: string) => url.includes("userdata")
      ? new Promise<unknown>((r) => { answer = r; })
      : Promise.resolve({ response: { store_items: [{ appid: 400, type: 0, name: "Portal" }] } }));
    const w = signInWindow();
    const m = mk({ userData: tmp("wire-ud-"), openSteamWebSignIn: w.open, steamWeb: { fetchJson, signedIn: vi.fn(async () => true), clearStorage: vi.fn(async () => {}) } });
    wireServices(m.win, m.deps);
    const p = m.handlers.get("connectSteamLibrary")!({});
    await vi.waitFor(() => expect(w.open).toHaveBeenCalled());
    await tick();
    w.finish(true);
    expect(await Promise.race([p, tick()])).toBe(true); // not held behind the owned-list fetch
    expect(m.sent.filter(([c]) => c === "libraryChanged")).toEqual([]);
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalled());
    answer({ rgOwnedApps: [400] });
    await vi.waitFor(() => expect(m.sent.some(([c]) => c === "libraryChanged")).toBe(true));
    expect((await m.handlers.get("library")!({})).map((g: Game) => g.id)).toContain("steam:400");
  });

  it("a background refresh sends libraryChanged only when the owned list changed", async () => {
    const ud = tmp("wire-ud-");
    writeFileSync(join(ud, "steam-owned.json"), JSON.stringify({ version: 1, fetchedAt: 1, apps: [{ appId: "400", name: "Portal" }], skipped: [] }));
    let owned = [400];
    const fetchJson = vi.fn(async (url: string) => url.includes("userdata") ? { rgOwnedApps: owned } : { response: { store_items: [{ appid: 70, type: 0, name: "Half-Life" }] } });
    const m = mk({ userData: ud, steamWeb: { fetchJson, signedIn: vi.fn(async () => true), clearStorage: vi.fn(async () => {}) } });
    wireServices(m.win, m.deps);
    await m.handlers.get("library")!({}); // starts the first refresh
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
    await tick();
    expect(m.sent.filter(([c]) => c === "libraryChanged")).toEqual([]);
    owned = [400, 70];
    const every = vi.mocked(m.deps.setInterval!).mock.calls.find(([, ms]) => ms === 30 * 60_000)![0];
    every();
    await vi.waitFor(() => expect(m.sent.filter(([c]) => c === "libraryChanged")).toHaveLength(1));
  });

  it("a download that finishes sends libraryChanged, watched in the background while downloads are active", async () => {
    const home = tmp("wire-steam-");
    const root = join(home, ".local/share/Steam");
    mkdirSync(join(root, "steamapps"), { recursive: true });
    const acf = join(root, "steamapps/appmanifest_70.acf");
    const manifest = (flags: number) => `"AppState"\n{\n"appid" "70"\n"name" "Half-Life"\n"StateFlags" "${flags}"\n"BytesDownloaded" "500"\n"BytesToDownload" "2000"\n}\n`;
    writeFileSync(acf, manifest(1026));
    let now = 0;
    const m = mk({ homedir: home, exists: existsSync, statfs: async () => ({ bavail: 1, bsize: 1, blocks: 1 }), now: () => now });
    wireServices(m.win, m.deps);
    await m.handlers.get("downloads")!({});
    const watch = vi.mocked(m.deps.setInterval!).mock.calls.find(([, ms]) => ms === 5000);
    expect(watch).toBeTruthy();
    writeFileSync(acf, manifest(4));
    now = 10_000;
    watch![0]();
    await vi.waitFor(() => expect(m.sent.filter(([c]) => c === "libraryChanged")).toHaveLength(1));
    await vi.waitFor(() => expect(m.deps.clearInterval).toHaveBeenCalled()); // nothing active: the watch stops
  });

  it("busy events tell the renderer a Steam window is opening, open, then gone", async () => {
    const w = signInWindow();
    const m = mk({ openSteamWebSignIn: w.open, steamWeb: { fetchJson: vi.fn(() => new Promise<unknown>(() => {})), signedIn: vi.fn(async () => true), clearStorage: vi.fn(async () => {}) } });
    wireServices(m.win, m.deps);
    const p = m.handlers.get("connectSteamLibrary")!({});
    await vi.waitFor(() => expect(m.sent).toContainEqual(["busy", { flow: "webSignIn", phase: "open" }]));
    w.finish(false);
    await p;
    expect(m.sent.filter(([c]) => c === "busy").map(([, b]) => b)).toEqual([
      { flow: "webSignIn", phase: "opening" }, { flow: "webSignIn", phase: "open" }, null,
    ]);
  });
});
