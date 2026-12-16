import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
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
      if (ch === "input" || ch === "session") continue;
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
});
