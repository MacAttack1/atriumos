import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SessionController } from "../../src/main/session/controller";
import type { Game, SessionState } from "../../src/shared/types";

const game: Game = { id: "steam:620", store: "steam", appId: "620", title: "Portal 2", installed: true,
  art: { portrait: "", hero: "" } };

function setup(withInput = true) {
  let apps: number[] | null = [];
  let t = 1000;
  const gamescope = {
    showOverlay: vi.fn(async (_w: number, _on: boolean) => {}), focusApp: vi.fn(async () => {}), focusLauncher: vi.fn(async () => {}),
    focusableApps: vi.fn(async () => apps),
    retagSteamWindows: vi.fn(async (_launcher: number) => 0),
  };
  const input = { setMode: vi.fn(async (_m: string) => {}) };
  const steam = { launch: vi.fn(), closeGame: vi.fn(async () => {}) };
  const emitted: SessionState[] = [];
  const c = new SessionController({
    gamescope: gamescope as never, input: withInput ? (input as never) : null, steam: steam as never,
    windowId: 42, now: () => t, emit: (s) => emitted.push(s),
  });
  return { c, gamescope, input, steam, emitted, setApps: (a: number[] | null) => { apps = a; }, advance: (ms: number) => { t += ms; } };
}

/** The game window is gone: three polls in a row that read the list and did not find it. */
const gone = async (s: { c: SessionController }) => { for (let i = 0; i < 3; i++) await s.c.tick(); };

describe("SessionController", () => {
  it("starts at home", () => { expect(setup().c.state).toEqual({ kind: "home" }); });

  it("every tick keeps Steam's windows from claiming the launcher's app id", async () => {
    const s = setup();
    await s.c.tick();
    expect(s.gamescope.retagSteamWindows).toHaveBeenCalledWith(42);
    s.c.launch(game);
    await s.c.tick();
    expect(s.gamescope.retagSteamWindows).toHaveBeenCalledTimes(2);
  });

  it("a failing retag does not stop the tick", async () => {
    const s = setup();
    s.gamescope.retagSteamWindows.mockRejectedValueOnce(new Error("xprop gone"));
    s.c.launch(game);
    s.setApps([620]);
    await s.c.tick();
    expect(s.c.state.kind).toBe("inGame");
  });

  it("launch -> launching, then inGame once the app window exists", async () => {
    const s = setup();
    await s.c.launch(game);
    expect(s.c.state).toEqual({ kind: "launching", gameId: "steam:620", since: 1000 });
    expect(s.steam.launch).toHaveBeenCalledWith("620");
    expect(s.input.setMode).toHaveBeenCalledWith("pass");
    expect(s.gamescope.showOverlay).toHaveBeenCalledWith(42, false);
    expect(s.gamescope.focusApp).toHaveBeenCalledWith(620);
    await s.c.tick();
    expect(s.c.state.kind).toBe("launching");
    s.setApps([620]);
    await s.c.tick();
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
  });

  async function inGame() {
    const s = setup(); s.setApps([620]);
    await s.c.launch(game); await s.c.tick();
    s.input.setMode.mockClear(); s.gamescope.showOverlay.mockClear();
    return s;
  }

  it("home in game opens the overlay (mode all, STEAM_OVERLAY on)", async () => {
    const s = await inGame();
    await s.c.onInput("home");
    expect(s.c.state).toEqual({ kind: "overlay", gameId: "steam:620" });
    expect(s.input.setMode).toHaveBeenCalledWith("all");
    expect(s.gamescope.showOverlay).toHaveBeenCalledWith(42, true);
  });

  it("back and home in the overlay return to the game (mode pass)", async () => {
    for (const a of ["back", "home"] as const) {
      const s = await inGame();
      await s.c.onInput("home");
      await s.c.onInput(a);
      expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
      expect(s.input.setMode).toHaveBeenLastCalledWith("pass");
      expect(s.gamescope.showOverlay).toHaveBeenLastCalledWith(42, false);
    }
  });

  it("back with the overlay Quick Menu open does not resume; home still does", async () => {
    const s = await inGame();
    await s.c.onInput("home");
    s.c.setModal(true);
    await s.c.onInput("back");
    expect(s.c.state).toEqual({ kind: "overlay", gameId: "steam:620" });
    await s.c.onInput("home");
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
  });

  it("back with the Quick Menu closed again resumes", async () => {
    const s = await inGame();
    await s.c.onInput("home");
    s.c.setModal(true);
    s.c.setModal(false);
    await s.c.onInput("back");
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
  });

  it("the modal flag resets when the session leaves the overlay", async () => {
    const s = await inGame();
    await s.c.onInput("home");
    s.c.setModal(true);
    await s.c.resume();
    await s.c.onInput("home");
    expect(s.c.state.kind).toBe("overlay");
    await s.c.onInput("back");
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
  });

  it("the modal flag is ignored outside the overlay", async () => {
    const s = await inGame();
    s.c.setModal(true);
    await s.c.onInput("home");
    await s.c.onInput("back");
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
  });

  it("the modal flag resets when the game exits during the overlay", async () => {
    const s = await inGame();
    await s.c.onInput("home");
    s.c.setModal(true);
    s.setApps([]);
    await gone(s);
    expect(s.c.state.kind).toBe("home");
    s.setApps([620]);
    await s.c.launch(game); await s.c.tick();
    await s.c.onInput("home");
    await s.c.onInput("back");
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
  });

  it("resume from overlay returns to the game; elsewhere it is a no-op", async () => {
    const s = await inGame();
    await s.c.resume();
    expect(s.c.state.kind).toBe("inGame");
    expect(s.input.setMode).not.toHaveBeenCalled();
    await s.c.onInput("home");
    await s.c.resume();
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
    expect(s.input.setMode).toHaveBeenLastCalledWith("pass");
    expect(s.gamescope.showOverlay).toHaveBeenLastCalledWith(42, false);
    const h = setup(); await h.c.resume();
    expect(h.c.state.kind).toBe("home");
    expect(h.emitted).toEqual([]);
  });

  it("other input is ignored in game and at home", async () => {
    const s = await inGame();
    await s.c.onInput("back"); await s.c.onInput("accept");
    expect(s.c.state.kind).toBe("inGame");
    const h = setup(); await h.c.onInput("home");
    expect(h.c.state.kind).toBe("home");
  });

  it("game disappearing returns home and resets", async () => {
    for (const open of [false, true]) {
      const s = await inGame();
      if (open) await s.c.onInput("home");
      s.setApps([]); s.input.setMode.mockClear(); s.gamescope.showOverlay.mockClear();
      await gone(s);
      expect(s.c.state).toEqual({ kind: "home" });
      expect(s.gamescope.focusLauncher).toHaveBeenCalled();
      expect(s.gamescope.showOverlay).toHaveBeenCalledWith(42, false);
      expect(s.input.setMode).toHaveBeenCalledWith("all");
    }
  });

  it("one failed poll (xprop error or timeout) does not end the session", async () => {
    for (const open of [false, true]) {
      const s = await inGame();
      if (open) await s.c.onInput("home");
      s.setApps(null);
      for (let i = 0; i < 10; i++) await s.c.tick();
      expect(s.c.state.kind).toBe(open ? "overlay" : "inGame");
      expect(s.gamescope.focusLauncher).not.toHaveBeenCalled();
    }
  });

  it("the game window briefly missing (launcher-to-game handoff) does not end the session", async () => {
    const s = await inGame();
    s.setApps([]); await s.c.tick(); await s.c.tick();
    s.setApps(null); await s.c.tick(); // a failed poll neither counts nor clears
    s.setApps([620]); await s.c.tick();
    s.setApps([]); await s.c.tick(); await s.c.tick();
    expect(s.c.state.kind).toBe("inGame");
    await s.c.tick();
    expect(s.c.state).toEqual({ kind: "home" });
  });

  it("launch with no window times out to home after 90s", async () => {
    const s = setup();
    await s.c.launch(game);
    s.advance(89_999); await s.c.tick();
    expect(s.c.state.kind).toBe("launching");
    s.advance(1); await s.c.tick();
    expect(s.c.state).toEqual({ kind: "home" });
    expect(s.gamescope.focusLauncher).toHaveBeenCalled();
    expect(s.input.setMode).toHaveBeenLastCalledWith("all");
  });

  it("a game window that appears after the 90 s timeout is adopted (I4)", async () => {
    const s = setup();
    await s.c.launch(game);
    s.advance(90_000); await s.c.tick();
    expect(s.c.state).toEqual({ kind: "home" });
    s.advance(60_000); await s.c.tick();
    expect(s.c.state).toEqual({ kind: "home" });
    s.input.setMode.mockClear(); s.gamescope.focusApp.mockClear(); s.gamescope.showOverlay.mockClear();
    s.setApps([620]);
    s.advance(120_000); await s.c.tick();
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
    expect(s.input.setMode).toHaveBeenLastCalledWith("pass");
    expect(s.gamescope.showOverlay).toHaveBeenLastCalledWith(42, false);
    expect(s.gamescope.focusApp).toHaveBeenCalledWith(620);
    // From here it is a normal session: Home opens the overlay, Close game works.
    await s.c.onInput("home");
    expect(s.c.state.kind).toBe("overlay");
    await s.c.closeGame();
    expect(s.steam.closeGame).toHaveBeenCalledWith("620");
    expect(s.c.state).toEqual({ kind: "home" });
  });

  it("the late-window watch ends after 10 minutes and on a new launch", async () => {
    const s = setup();
    await s.c.launch(game);
    s.advance(90_000); await s.c.tick();
    s.advance(10 * 60_000 + 1); await s.c.tick();
    s.setApps([620]); await s.c.tick();
    expect(s.c.state).toEqual({ kind: "home" });

    const t = setup();
    await t.c.launch(game);
    t.advance(90_000); await t.c.tick();
    await t.c.launch({ ...game, appId: "7", id: "steam:7" });
    t.advance(90_000); await t.c.tick(); // game 7 times out too: now 7 is watched, not 620
    t.setApps([620]); await t.c.tick();
    expect(t.c.state).toEqual({ kind: "home" });
    t.setApps([7]); await t.c.tick();
    expect(t.c.state).toEqual({ kind: "inGame", gameId: "steam:7" });
  });

  it("works with no InputPlumber", async () => {
    const s = setup(false); s.setApps([620]);
    await s.c.launch(game); await s.c.tick();
    await s.c.onInput("home");
    expect(s.c.state.kind).toBe("overlay");
    await s.c.onInput("back");
    s.setApps([]); await gone(s);
    expect(s.c.state.kind).toBe("home");
  });

  it("closeGame closes the app and resets home", async () => {
    const s = await inGame();
    await s.c.closeGame();
    expect(s.steam.closeGame).toHaveBeenCalledWith("620");
    expect(s.c.state).toEqual({ kind: "home" });
    expect(s.gamescope.focusLauncher).toHaveBeenCalled();
    expect(s.input.setMode).toHaveBeenLastCalledWith("all");
  });

  it("emits every state", async () => {
    const s = setup(); s.setApps([620]);
    await s.c.launch(game); await s.c.tick(); await s.c.onInput("home"); await s.c.onInput("back");
    s.setApps([]); await gone(s);
    expect(s.emitted.map((e) => e.kind)).toEqual(["launching", "inGame", "overlay", "inGame", "home"]);
  });

  it("ignores a second launch while not home", async () => {
    const s = setup(); await s.c.launch(game); await s.c.launch({ ...game, appId: "7", id: "steam:7" });
    expect(s.steam.launch).toHaveBeenCalledTimes(1);
  });
});

describe("SessionController stale async steps", () => {
  const deferred = <T,>() => { let res!: (v: T) => void; const p = new Promise<T>((r) => { res = r; }); return { p, res }; };

  it("closeGame during an in-flight tick does not leave a phantom inGame", async () => {
    const s = setup(); s.setApps([620]);
    await s.c.launch(game);
    const d = deferred<number[]>();
    s.gamescope.focusableApps.mockImplementationOnce(() => d.p);
    const tick = s.c.tick();
    await s.c.closeGame();
    d.res([620]); await tick;
    expect(s.c.state).toEqual({ kind: "home" });
    await s.c.launch({ ...game, appId: "7", id: "steam:7" });
    expect(s.steam.launch).toHaveBeenLastCalledWith("7");
  });

  it("a new launch during closeGame's grace period is not wiped", async () => {
    const s = setup();
    s.setApps([620]);
    await s.c.launch(game); await s.c.tick();
    const d = deferred<void>();
    s.steam.closeGame.mockImplementationOnce(() => d.p);
    const closing = s.c.closeGame();
    s.setApps([]); await gone(s);
    expect(s.c.state.kind).toBe("home");
    await s.c.launch({ ...game, appId: "7", id: "steam:7" });
    d.res(); await closing;
    expect(s.c.state).toMatchObject({ kind: "launching", gameId: "steam:7" });
  });

  it("a reset landing mid-launch does not leave focusApp last", async () => {
    const s = setup();
    const d = deferred<void>();
    s.input.setMode.mockImplementationOnce(() => d.p);
    const launching = s.c.launch(game);
    const closing = s.c.closeGame(); // its reset is queued behind the launch's in-flight step
    await Promise.resolve();
    d.res(); await launching; await closing;
    expect(s.c.state.kind).toBe("home");
    expect(s.gamescope.focusApp).not.toHaveBeenCalled();
  });

  it("closeGame returns home even if steam.closeGame throws", async () => {
    const s = await (async () => { const x = setup(); x.setApps([620]); await x.c.launch(game); await x.c.tick(); return x; })();
    s.steam.closeGame.mockRejectedValueOnce(new Error("EPERM"));
    await expect(s.c.closeGame()).rejects.toThrow("EPERM");
    expect(s.c.state).toEqual({ kind: "home" });
    expect(s.gamescope.focusLauncher).toHaveBeenCalled();
  });
});

describe("SessionController.connectSteam", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function mk(opts: { windowAfter?: number; signedInAfter?: number; input?: { setMode: ReturnType<typeof vi.fn> } }) {
    let elapsed = 0;
    const tm = setInterval(() => {}, 1e9); clearInterval(tm);
    const gamescope = {
      findWindowByClass: vi.fn(async () => (opts.windowAfter !== undefined && Date.now() - start >= opts.windowAfter ? 99 : null)),
      focusWindow: vi.fn(async () => {}), clearFocusWindow: vi.fn(async () => {}), focusLauncher: vi.fn(async () => {}),
    };
    const start = Date.now();
    const steam = {
      connect: vi.fn(), startHidden: vi.fn(async () => {}),
      state: vi.fn(async () => ({ installed: true, running: true,
        signedIn: opts.signedInAfter !== undefined && Date.now() - start >= opts.signedInAfter })),
    };
    void elapsed;
    const c = new SessionController({ gamescope: gamescope as never, input: (opts.input ?? null) as never, steam: steam as never,
      windowId: 1, now: () => Date.now(), emit: () => {} });
    return { c, gamescope, steam };
  }

  it("focuses the Steam window, waits for sign-in, then restores the launcher and starts hidden", async () => {
    const { c, gamescope, steam } = mk({ windowAfter: 3000, signedInAfter: 20_000 });
    const p = c.connectSteam();
    await vi.advanceTimersByTimeAsync(0);
    expect(steam.connect).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(gamescope.focusWindow).toHaveBeenCalledWith(99);
    expect(gamescope.clearFocusWindow).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    await p;
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
    expect(gamescope.focusLauncher).toHaveBeenCalled();
    expect(steam.startHidden).toHaveBeenCalled();
  });

  it("no window within 30s still refocuses the launcher", async () => {
    const { c, gamescope, steam } = mk({});
    const p = c.connectSteam();
    await vi.advanceTimersByTimeAsync(31_000);
    await p;
    expect(gamescope.focusWindow).not.toHaveBeenCalled();
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
    expect(gamescope.focusLauncher).toHaveBeenCalled();
    expect(steam.startHidden).not.toHaveBeenCalled();
  });

  it("gives up after 10 minutes without sign-in but restores the launcher", async () => {
    const { c, gamescope } = mk({ windowAfter: 0 });
    const p = c.connectSteam();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    await p;
    expect(gamescope.focusLauncher).toHaveBeenCalled();
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
  });

  it("restores the launcher even if a step throws", async () => {
    const { c, gamescope } = mk({});
    gamescope.findWindowByClass.mockRejectedValueOnce(new Error("xprop"));
    await expect(c.connectSteam()).rejects.toThrow("xprop");
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
    expect(gamescope.focusLauncher).toHaveBeenCalled();
  });

  it("is a no-op unless the session is home", async () => {
    const { c, steam, gamescope } = mk({});
    c.state = { kind: "overlay", gameId: "steam:620" };
    await c.connectSteam();
    expect(steam.connect).not.toHaveBeenCalled();
    expect(gamescope.focusLauncher).not.toHaveBeenCalled();
  });

  it("while Steam's sign-in is up the controller drives it (pass mode); Guide cancels and restores the launcher (I8)", async () => {
    const input = { setMode: vi.fn(async (_m: string) => {}) };
    const { c, gamescope, steam } = mk({ windowAfter: 0, input });
    let done = false;
    const p = c.connectSteam().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(5000);
    expect(gamescope.focusWindow).toHaveBeenCalledWith(99);
    expect(input.setMode).toHaveBeenLastCalledWith("pass");
    expect(done).toBe(false);
    await c.onInput("home"); // Guide: InputPlumber switched the device to ALL and sent it to us
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(done).toBe(true);
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
    expect(gamescope.focusLauncher).toHaveBeenCalled();
    expect(input.setMode).toHaveBeenLastCalledWith("all");
    expect(steam.startHidden).not.toHaveBeenCalled();
    expect(c.state).toEqual({ kind: "home" });
  });

  it("the 10 minute sign-in timeout also puts the controller back on the launcher (mode all)", async () => {
    const input = { setMode: vi.fn(async (_m: string) => {}) };
    const { c } = mk({ windowAfter: 0, input });
    const p = c.connectSteam();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    await p;
    expect(input.setMode.mock.calls.map((x) => x[0])).toEqual(["pass", "all"]);
  });

  it("ignores concurrent calls", async () => {
    const { c, steam } = mk({ windowAfter: 0, signedInAfter: 2000 });
    const p1 = c.connectSteam(); const p2 = c.connectSteam();
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all([p1, p2]);
    expect(steam.connect).toHaveBeenCalledTimes(1);
  });
});

describe("SessionController.connectSteamLibrary and showSteamInstallDialog", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function mk() {
    const gamescope = {
      findWindowByClass: vi.fn(async () => 99),
      focusWindow: vi.fn(async () => {}), clearFocusWindow: vi.fn(async () => {}), focusLauncher: vi.fn(async () => {}),
    };
    const input = { setMode: vi.fn(async (_m: string) => {}) };
    const steam = { openInstallDialog: vi.fn() };
    const c = new SessionController({ gamescope: gamescope as never, input: input as never, steam: steam as never,
      windowId: 1, now: () => Date.now(), emit: () => {} });
    return { c, gamescope, input, steam };
  }
  function webWindow() {
    let finish!: (v: boolean) => void;
    const done = new Promise<boolean>((r) => { finish = r; });
    const close = vi.fn(() => finish(false));
    return { win: { windowId: 77, done, close }, finish, close };
  }

  it("connectSteamLibrary focuses the web window and restores the launcher", async () => {
    const { c, gamescope, input } = mk();
    const w = webWindow();
    const p = c.connectSteamLibrary(async () => w.win);
    await vi.advanceTimersByTimeAsync(0);
    expect(gamescope.focusWindow).toHaveBeenCalledWith(77);
    expect(gamescope.clearFocusWindow).not.toHaveBeenCalled();
    expect(input.setMode).not.toHaveBeenCalled();
    expect(await c.connectSteamLibrary(async () => w.win)).toBe(false); // second call ignored
    w.finish(true);
    expect(await p).toBe(true);
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
    expect(gamescope.focusLauncher).toHaveBeenCalled();
    expect(input.setMode).not.toHaveBeenCalled();
  });

  it("Guide cancels the web sign-in and closes the window; so does Back", async () => {
    for (const a of ["home", "back"] as const) {
      const { c, gamescope } = mk();
      const w = webWindow();
      const p = c.connectSteamLibrary(async () => w.win);
      await vi.advanceTimersByTimeAsync(0);
      await c.onInput(a);
      expect(await p).toBe(false);
      expect(w.close).toHaveBeenCalled();
      expect(gamescope.focusLauncher).toHaveBeenCalled();
    }
  });

  it("connectSteamLibrary closes the web window when focusing it fails", async () => {
    const { c, gamescope } = mk();
    gamescope.focusWindow.mockRejectedValueOnce(new Error("xprop gone"));
    const w = webWindow();
    await expect(c.connectSteamLibrary(async () => w.win)).rejects.toThrow("xprop gone");
    expect(w.close).toHaveBeenCalled();
    expect(c.busy).toBe(false);
  });

  it("connectSteamLibrary does nothing in game", async () => {
    const { c, gamescope } = mk();
    c.state = { kind: "inGame", gameId: "steam:620" };
    const open = vi.fn();
    expect(await c.connectSteamLibrary(open as never)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(gamescope.focusLauncher).not.toHaveBeenCalled();
  });

  it("showSteamInstallDialog frames Steam's dialog and returns by itself when the download started", async () => {
    const { c, gamescope, input, steam } = mk();
    let started = false;
    let done = false;
    const p = c.showSteamInstallDialog("620", async () => started).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(steam.openInstallDialog).toHaveBeenCalledWith("620");
    expect(gamescope.focusWindow).toHaveBeenCalledWith(99);
    expect(input.setMode).toHaveBeenLastCalledWith("pass");
    await vi.advanceTimersByTimeAsync(7000);
    expect(done).toBe(false);
    started = true;
    await vi.advanceTimersByTimeAsync(2000);
    await p;
    expect(gamescope.clearFocusWindow).toHaveBeenCalled();
    expect(gamescope.focusLauncher).toHaveBeenCalled();
    expect(input.setMode).toHaveBeenLastCalledWith("all");
  });

  it("showSteamInstallDialog gives up after 3 minutes and Guide cancels it", async () => {
    const a = mk();
    const p = a.c.showSteamInstallDialog("620", async () => false);
    await vi.advanceTimersByTimeAsync(181_000);
    await p;
    expect(a.gamescope.focusLauncher).toHaveBeenCalled();
    const b = mk();
    const q = b.c.showSteamInstallDialog("620", async () => false);
    await vi.advanceTimersByTimeAsync(3000);
    await b.c.onInput("home");
    await vi.advanceTimersByTimeAsync(0);
    await q;
    expect(b.input.setMode).toHaveBeenLastCalledWith("all");
  });
});

describe("SessionController: InputPlumber mode follows the session (I2)", () => {
  const deferred = () => { let res!: () => void; const p = new Promise<void>((r) => { res = r; }); return { p, res }; };

  async function inGame() {
    const s = setup(); s.setApps([620]);
    await s.c.launch(game); await s.c.tick();
    s.input.setMode.mockClear(); s.gamescope.showOverlay.mockClear();
    return s;
  }

  it("quick (Guide+A) in game opens the overlay with the Quick Menu instead of leaving the game without input", async () => {
    const s = await inGame();
    await s.c.onInput("quick");
    expect(s.c.state).toEqual({ kind: "overlay", gameId: "steam:620", quick: true });
    expect(s.input.setMode).toHaveBeenLastCalledWith("all");
    expect(s.gamescope.showOverlay).toHaveBeenLastCalledWith(42, true);
  });

  it("Guide while launching puts the device back in pass mode", async () => {
    for (const a of ["home", "quick"] as const) {
      const s = setup();
      await s.c.launch(game);
      s.input.setMode.mockClear();
      await s.c.onInput(a);
      expect(s.c.state.kind).toBe("launching");
      expect(s.input.setMode).toHaveBeenCalledWith("pass");
      expect(s.input.setMode).toHaveBeenCalledTimes(1);
    }
  });

  it("a Home double-tap in game ends in the state of the last press: game, pass mode, overlay hidden", async () => {
    const s = await inGame();
    const calls: string[] = [];
    const slow = deferred();
    s.input.setMode.mockImplementation(async (m: string) => { calls.push("mode:" + m); if (m === "all") await slow.p; });
    s.gamescope.showOverlay.mockImplementation(async (_w: number, on: boolean) => { calls.push("overlay:" + on); });
    const first = s.c.onInput("home");      // overlay: all, overlay on (setMode("all") is slow)
    const second = s.c.onInput("home");     // resume: pass, overlay off
    await Promise.resolve();
    slow.res();
    await first; await second;
    expect(s.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
    expect(calls).toEqual(["mode:all", "overlay:true", "mode:pass", "overlay:false"]);
  });
});

describe("SessionController: Steam restarts never hit a running game (finding 4)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const deferred = () => { let res!: () => void; const p = new Promise<void>((r) => { res = r; }); return { p, res }; };

  function mk() {
    let apps: number[] | null = [];
    const gamescope = {
      showOverlay: vi.fn(async () => {}), focusApp: vi.fn(async () => {}), focusLauncher: vi.fn(async () => {}),
      focusableApps: vi.fn(async () => apps), retagSteamWindows: vi.fn(async () => 0),
      findWindowByClass: vi.fn(async () => 99), focusWindow: vi.fn(async () => {}), clearFocusWindow: vi.fn(async () => {}),
    };
    const steam = { launch: vi.fn(), closeGame: vi.fn(async () => {}), restartHidden: vi.fn(async () => {}), openInstallDialog: vi.fn() };
    const emitted: SessionState[] = [];
    const c = new SessionController({ gamescope: gamescope as never, input: null, steam: steam as never,
      windowId: 1, now: () => Date.now(), emit: (s) => emitted.push(s) });
    return { c, gamescope, steam, emitted, setApps: (a: number[] | null) => { apps = a; } };
  }

  it("restartSteam waits while a game runs and restarts once home", async () => {
    const s = mk();
    s.setApps([620]);
    await s.c.launch(game);
    await s.c.tick();
    expect(s.c.state.kind).toBe("inGame");
    let done = false;
    const p = s.c.restartSteam().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.steam.restartHidden).not.toHaveBeenCalled();
    expect(done).toBe(false);
    await s.c.closeGame();
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(s.steam.restartHidden).toHaveBeenCalledTimes(1);
  });

  it("restartSteam waits while a Steam window is framed above the launcher", async () => {
    const s = mk();
    let started = false;
    const dialog = s.c.showSteamInstallDialog("620", async () => started);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.c.busy).toBe(true);
    const p = s.c.restartSteam();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.steam.restartHidden).not.toHaveBeenCalled();
    started = true;
    await vi.advanceTimersByTimeAsync(3000);
    await dialog; await p;
    expect(s.steam.restartHidden).toHaveBeenCalledTimes(1);
  });

  it("a launch that timed out but is still watched for its window holds the restart until the watch ends or the game ends", async () => {
    // (a) the watch expires: the restart runs after 10 minutes
    const a = mk();
    await a.c.launch(game);
    await vi.advanceTimersByTimeAsync(90_000);
    await a.c.tick();
    expect(a.c.state).toEqual({ kind: "home" });
    const pa = a.c.restartSteam();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(a.steam.restartHidden).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 2000);
    await pa;
    expect(a.steam.restartHidden).toHaveBeenCalledTimes(1);

    // (b) the slow game's window appears: it is adopted, and the restart waits until it is closed
    const b = mk();
    await b.c.launch(game);
    await vi.advanceTimersByTimeAsync(90_000);
    await b.c.tick();
    const pb = b.c.restartSteam();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(b.steam.restartHidden).not.toHaveBeenCalled();
    b.setApps([620]);
    await b.c.tick();
    expect(b.c.state).toEqual({ kind: "inGame", gameId: "steam:620" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(b.steam.restartHidden).not.toHaveBeenCalled();
    await b.c.closeGame();
    await vi.advanceTimersByTimeAsync(1000);
    await pb;
    expect(b.steam.restartHidden).toHaveBeenCalledTimes(1);
  });

  it("restart requests made during a game share one restart when home", async () => {
    const s = mk();
    s.setApps([620]);
    await s.c.launch(game);
    await s.c.tick();
    const p1 = s.c.restartSteam();
    await vi.advanceTimersByTimeAsync(2000);
    const p2 = s.c.restartSteam();
    await vi.advanceTimersByTimeAsync(2000);
    await s.c.closeGame();
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all([p1, p2]);
    expect(s.steam.restartHidden).toHaveBeenCalledTimes(1);
  });

  it("a launch during a restart waits for Steam to come back, showing that Steam is restarting", async () => {
    const s = mk();
    const slow = deferred();
    s.steam.restartHidden.mockImplementation(() => slow.p);
    const r = s.c.restartSteam();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.steam.restartHidden).toHaveBeenCalled();
    const l = s.c.launch(game);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.c.state).toMatchObject({ kind: "launching", gameId: "steam:620", steamRestarting: true });
    expect(s.steam.launch).not.toHaveBeenCalled();
    slow.res();
    await r; await l;
    expect(s.steam.launch).toHaveBeenCalledWith("620");
    expect(s.c.state).toEqual({ kind: "launching", gameId: "steam:620", since: expect.any(Number) });
  });
});

describe("SessionController: framed windows are cancelable while they open, and say so (finding 6)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function mk(windowId: number | null = null) {
    const gamescope = {
      findWindowByClass: vi.fn(async () => windowId),
      focusWindow: vi.fn(async () => {}), clearFocusWindow: vi.fn(async () => {}), focusLauncher: vi.fn(async () => {}),
    };
    const input = { setMode: vi.fn(async (_m: string) => {}) };
    const steam = { openInstallDialog: vi.fn(), connect: vi.fn(), state: vi.fn(async () => ({ installed: true, running: true, signedIn: false })), startHidden: vi.fn(async () => {}) };
    const busy: unknown[] = [];
    const c = new SessionController({ gamescope: gamescope as never, input: input as never, steam: steam as never,
      windowId: 1, now: () => Date.now(), emit: () => {}, emitBusy: (b) => busy.push(b) });
    return { c, gamescope, input, steam, busy };
  }

  it("Guide while the install dialog's window is still being looked for cancels at once and stops the search", async () => {
    const s = mk(null);
    let outcome: string | undefined;
    const p = s.c.showSteamInstallDialog("620", async () => false).then((o) => { outcome = o; });
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.busy).toEqual([{ flow: "installDialog", phase: "opening" }]);
    await s.c.onInput("home");
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(outcome).toBe("canceled");
    const searches = s.gamescope.findWindowByClass.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.gamescope.findWindowByClass.mock.calls.length).toBe(searches);
    expect(s.busy.at(-1)).toBeNull();
    expect(s.c.busy).toBe(false);
  });

  it("Guide while Steam's sign-in window is being looked for cancels it", async () => {
    const s = mk(null);
    let done = false;
    const p = s.c.connectSteam().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.busy).toEqual([{ flow: "signIn", phase: "opening" }]);
    await s.c.onInput("home");
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(done).toBe(true);
    expect(s.gamescope.focusWindow).not.toHaveBeenCalled();
  });

  it("reports opening, then open once the window is shown, then nothing", async () => {
    const s = mk(99);
    let started = false;
    const p = s.c.showSteamInstallDialog("620", async () => started);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.busy).toEqual([{ flow: "installDialog", phase: "opening" }, { flow: "installDialog", phase: "open" }]);
    started = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toBe("started");
    expect(s.busy.at(-1)).toBeNull();
  });

  it("showSteamInstallDialog says why it ended: timeout, notShown when no window or not home", async () => {
    const a = mk(99);
    const pa = a.c.showSteamInstallDialog("620", async () => false);
    await vi.advanceTimersByTimeAsync(181_000);
    expect(await pa).toBe("timeout");
    const b = mk(null);
    const pb = b.c.showSteamInstallDialog("620", async () => false);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await pb).toBe("notShown");
    const c = mk(99);
    c.c.state = { kind: "inGame", gameId: "steam:620" };
    expect(await c.c.showSteamInstallDialog("620", async () => false)).toBe("notShown");
    expect(c.steam.openInstallDialog).not.toHaveBeenCalled();
  });
});
