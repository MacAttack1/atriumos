// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../../src/renderer/App";
import type { AtriumApi, BusyState, ChangeEntry, Game, InputAction, SessionState, SteamState, SystemStatus, UpdateState, OsVersion } from "../../src/shared/types";

const game = (appId: string, title: string, lastPlayed?: number): Game => ({
  id: "steam:" + appId, store: "steam", appId, title, installed: true, sizeBytes: 12_400_000_000, lastPlayed,
  art: { portrait: `file:///art/${appId}p.jpg`, hero: `file:///art/${appId}h.jpg` },
});
const GAMES = [game("400", "Portal", 1000), game("620", "Portal 2", 3000), game("730", "Counter-Strike 2", 2000)];

const STATUS: SystemStatus = { batteryPercent: 76, charging: true, wifiConnected: true, wifiSsid: "home",
  brightness: 50, volume: 40, muted: false, bluetoothOn: true, powerProfile: "balanced" };

let inputCb: ((a: InputAction) => void) | null;
let sessionCb: ((s: SessionState) => void) | null;
let libraryChangedCb: (() => void) | null;
let busyCb: ((b: BusyState) => void) | null;
let initialSession: SessionState = { kind: "home" };
const CUR: OsVersion = { version: "20261215.1111111", digest: "sha256:aaa", timestamp: null, revision: "1111111" };
const NEXT: OsVersion = { version: "20261216.84e5010", digest: "sha256:bbb", timestamp: null, revision: "84e5010" };
let updateState: UpdateState = { kind: "upToDate", current: CUR, checkedAt: 1 };
let changes: ChangeEntry[] = [];
let api: { [K in keyof AtriumApi]: ReturnType<typeof vi.fn> };

function fake(games: Game[] = GAMES, steam: SteamState = { installed: true, signedIn: true, running: true }) {
  inputCb = null; sessionCb = null; libraryChangedCb = null; busyCb = null;
  api = {
    library: vi.fn(async () => games), launch: vi.fn(async () => {}), closeGame: vi.fn(async () => {}),
    resume: vi.fn(async () => {}), steamState: vi.fn(async () => steam), connectSteam: vi.fn(async () => {}),
    system: vi.fn(async () => ({ ...STATUS })), setBrightness: vi.fn(async () => {}), setVolume: vi.fn(async () => {}),
    setMuted: vi.fn(async () => {}), setWifi: vi.fn(async () => {}), setBluetooth: vi.fn(async () => {}),
    setPowerProfile: vi.fn(async () => {}), power: vi.fn(async () => {}),
    release: vi.fn(async () => ({ name: "AtriumOS", version: "0.1.0" })),
    updateStatus: vi.fn(async () => updateState), checkForUpdates: vi.fn(async () => updateState),
    downloadUpdate: vi.fn(async () => updateState), changelog: vi.fn(async () => changes), restartToUpdate: vi.fn(async () => {}),
    quickMenu: vi.fn(async () => {}), session: vi.fn(async () => initialSession),
    steamLibraryState: vi.fn(async () => ({ connected: false, lastSync: null })), connectSteamLibrary: vi.fn(async () => false),
    disconnectSteamLibrary: vi.fn(async () => {}), install: vi.fn(async () => "queued"),
    downloads: vi.fn(async () => ({ items: [], drives: [] })),
    onInput: vi.fn((cb) => { inputCb = cb; return () => { inputCb = null; }; }),
    onSession: vi.fn((cb) => { sessionCb = cb; return () => { sessionCb = null; }; }),
    onLibraryChanged: vi.fn((cb) => { libraryChangedCb = cb; return () => { libraryChangedCb = null; }; }),
    onBusy: vi.fn((cb) => { busyCb = cb; return () => { busyCb = null; }; }),
  };
  (window as unknown as { atrium: unknown }).atrium = api;
}
// One act() per action, like real input: each press arrives in its own task and React renders between them.
const press = (...as: InputAction[]) => { for (const a of as) act(() => { inputCb!(a); }); };
const session = (s: SessionState) => act(() => { sessionCb!(s); });
const focused = () => document.querySelector("[data-focused='true']");
const quickFocused = () => screen.getByRole("dialog", { name: "Quick Menu" }).querySelector("[data-focused='true']");

beforeEach(() => { updateState = { kind: "upToDate", current: CUR, checkedAt: 1 }; changes = []; localStorage.clear(); initialSession = { kind: "home" }; fake(); });
afterEach(() => cleanup());

describe("App", () => {
  it("shows the AtriumOS wordmark and the four tabs in order", async () => {
    render(<App />);
    expect(screen.getByText("AtriumOS")).toBeTruthy();
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["Home", "Library", "Downloads", "Settings"]);
    await screen.findByRole("heading", { name: "Portal 2" });
  });

  it("renders the Home hero for the most recent game with Play focused", async () => {
    render(<App />);
    const hero = await screen.findByRole("heading", { name: "Portal 2" });
    expect(hero.closest("[data-testid='hero']")).toBeTruthy();
    expect(focused()?.textContent).toBe("Play");
    expect(screen.getByText("Continue")).toBeTruthy();
    expect(screen.getByText("Installed")).toBeTruthy();
  });

  it("Play on the Home hero launches the most recent game", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("accept");
    expect(api.launch).toHaveBeenCalledWith("steam:620");
  });

  it("downloads tab appears between Library and Settings; tabNext, tabPrev and home navigate", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Library" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByTestId("game-card")).toHaveLength(3);
    expect(screen.getAllByText("Steam").length).toBeGreaterThanOrEqual(3);
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Downloads" }).getAttribute("aria-selected")).toBe("true");
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
    press("tabPrev", "tabPrev");
    expect(screen.getByRole("tab", { name: "Library" }).getAttribute("aria-selected")).toBe("true");
    press("home");
    expect(screen.getByRole("tab", { name: "Home" }).getAttribute("aria-selected")).toBe("true");
  });

  it("accept on a card shows the Game page; Play calls launch(\"steam:620\")", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "right", "right");
    expect(focused()?.textContent).toContain("Portal 2");
    press("accept");
    const page = screen.getByTestId("game-page");
    expect(page.textContent).toContain("Portal 2");
    expect(page.textContent).toContain("11.5 GB"); // 12.4e9 bytes in binary units, as Downloads shows it
    expect(focused()?.textContent).toBe("Play");
    press("accept");
    expect(api.launch).toHaveBeenCalledWith("steam:620");
    press("back");
    expect(screen.queryByTestId("game-page")).toBeNull();
    expect(screen.getAllByTestId("game-card")).toHaveLength(3);
  });

  it("search: action opens the on-screen keyboard and typing filters the grid", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "action");
    expect(screen.getByTestId("osk")).toBeTruthy();
    // keyboard opens on "1"; row 2 (qwerty) down, then "c" is row 3 col 2... navigate: down x3 = zxcv row, right x2 = "c"
    press("down", "down", "down", "right", "right");
    expect(focused()?.textContent).toBe("c");
    press("accept");
    expect(screen.getAllByTestId("game-card")).toHaveLength(1);
    press("back");
    expect(screen.queryByTestId("osk")).toBeNull();
    expect(screen.getAllByTestId("game-card")).toHaveLength(1);
  });

  it("quick opens the Quick Menu; right on brightness calls setBrightness(old+5); back closes", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("quick");
    expect(screen.getByRole("dialog", { name: "Quick Menu" })).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("slider-brightness").textContent).toContain("50"));
    press("right");
    expect(api.setBrightness).toHaveBeenCalledWith(55);
    press("down", "left");
    expect(api.setVolume).toHaveBeenCalledWith(35);
    press("back");
    expect(screen.queryByRole("dialog", { name: "Quick Menu" })).toBeNull();
  });

  it("session overlay shows Resume and Close game; Close game calls closeGame", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "overlay", gameId: "steam:620" });
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close game" })).toBeTruthy();
    expect(focused()?.textContent).toBe("Resume");
    press("down");
    expect(focused()?.textContent).toBe("Close game");
    press("accept");
    expect(api.closeGame).toHaveBeenCalled();
  });

  it("overlay: Resume calls resume; home/back/tabs never navigate the launcher", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext");
    session({ kind: "overlay", gameId: "steam:620" });
    press("home", "back", "tabNext");
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    press("tabPrev");
    session({ kind: "overlay", gameId: "steam:620" });
    press("accept");
    expect(api.resume).toHaveBeenCalled();
    session({ kind: "home" });
    expect(screen.getByRole("tab", { name: "Library" }).getAttribute("aria-selected")).toBe("true");
  });

  it("Restart, Shut Down and Switch to Desktop ask first: A confirms, B cancels; Sleep is one press", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("quick");
    await waitFor(() => expect(screen.getByTestId("slider-brightness").textContent).toContain("50"));
    press("down", "down", "down", "down");
    expect(quickFocused()?.textContent).toBe("Sleep");
    press("right");
    expect(quickFocused()?.textContent).toBe("Restart");
    press("accept");
    expect(api.power).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Restart?" })).toBeTruthy();
    press("back");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Quick Menu" })).toBeTruthy();
    expect(api.power).not.toHaveBeenCalled();
    press("accept", "accept");
    expect(api.power).toHaveBeenCalledWith("restart");
    for (const [moves, id, title] of [[["down", "left"], "shutdown", "Shut down?"], [["down", "right"], "desktop", "Switch to Desktop?"]] as const) {
      api.power.mockClear();
      press(...moves);
      press("accept");
      expect(screen.getByRole("alertdialog", { name: title })).toBeTruthy();
      expect(api.power).not.toHaveBeenCalled();
      press("accept");
      expect(api.power).toHaveBeenCalledWith(id);
      press("up");
    }
    api.power.mockClear();
    press("left");
    expect(quickFocused()?.textContent).toBe("Sleep");
    press("accept");
    expect(api.power).toHaveBeenCalledWith("sleep");
  });

  it("over a running game the confirm warns about unsaved progress", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "overlay", gameId: "steam:620" });
    press("quick");
    await waitFor(() => expect(screen.getByTestId("slider-brightness").textContent).toContain("50"));
    press("down", "down", "down", "down", "down", "accept");
    const dlg = screen.getByRole("alertdialog", { name: "Shut down?" });
    expect(dlg.textContent).toContain("Unsaved game progress will be lost.");
    press("back");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Quick Menu" })).toBeTruthy();
    expect(api.power).not.toHaveBeenCalled();
  });

  it("overlay: Quick Menu opens over the panel and back returns to the panel", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "overlay", gameId: "steam:620" });
    press("down", "down");
    expect(focused()?.textContent).toBe("Quick Menu");
    press("accept");
    expect(screen.getByRole("dialog", { name: "Quick Menu" })).toBeTruthy();
    press("back");
    expect(screen.queryByRole("dialog", { name: "Quick Menu" })).toBeNull();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
  });

  it("overlay opened by the in-game quick chord shows the Quick Menu over the panel", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "inGame", gameId: "steam:620" });
    session({ kind: "overlay", gameId: "steam:620", quick: true });
    expect(screen.getByRole("dialog", { name: "Quick Menu" })).toBeTruthy();
    expect(api.quickMenu).toHaveBeenLastCalledWith(true);
    press("back");
    expect(screen.queryByRole("dialog", { name: "Quick Menu" })).toBeNull();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
  });

  it("overlay: tells the main process while the Quick Menu is open over the panel", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "overlay", gameId: "steam:620" });
    press("quick");
    expect(api.quickMenu).toHaveBeenLastCalledWith(true);
    press("back");
    expect(api.quickMenu).toHaveBeenLastCalledWith(false);
    press("down", "down", "accept");
    expect(api.quickMenu).toHaveBeenLastCalledWith(true);
  });

  it("the Quick Menu outside the overlay never sets the main-process modal flag", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("quick");
    expect(api.quickMenu).not.toHaveBeenCalledWith(true);
  });

  it("mounting mid-game asks for the current session and shows the in-game panel", async () => {
    initialSession = { kind: "overlay", gameId: "steam:620" };
    render(<App />);
    expect(await screen.findByRole("button", { name: "Resume" })).toBeTruthy();
    expect(api.session).toHaveBeenCalled();
  });

  it("a session event that arrives before the getter resolves wins", async () => {
    let resolve!: (s: SessionState) => void;
    api.session = vi.fn(() => new Promise<SessionState>((r) => { resolve = r; }));
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "launching", gameId: "steam:620", since: 0 });
    await act(async () => { resolve({ kind: "home" }); });
    expect(screen.getByText("Starting Portal 2…")).toBeTruthy();
  });

  it("launching shows a calm Starting screen; inGame shows nothing interactive; home reloads the library", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "launching", gameId: "steam:620", since: 0 });
    expect(screen.getByText("Starting Portal 2…")).toBeTruthy();
    session({ kind: "inGame", gameId: "steam:620" });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    press("accept");
    expect(api.launch).not.toHaveBeenCalled();
    const before = api.library.mock.calls.length;
    session({ kind: "home" });
    await waitFor(() => expect(api.library.mock.calls.length).toBe(before + 1));
  });

  it("a launch that waits for a Steam restart says Steam is restarting", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    session({ kind: "launching", gameId: "steam:620", since: 0, steamRestarting: true });
    expect(screen.getByText("Steam is restarting…")).toBeTruthy();
    session({ kind: "launching", gameId: "steam:620", since: 1 });
    expect(screen.queryByText("Steam is restarting…")).toBeNull();
    expect(screen.getByText("Starting Portal 2…")).toBeTruthy();
  });

  it("an owned game that is not installed never appears on Home", async () => {
    const owned: Game = { ...game("70", "Aardvark Quest"), installed: false, sizeBytes: undefined };
    fake([owned, game("440", "Zed Fortress")]);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Zed Fortress" })).toBeTruthy();
    expect(screen.queryByText("Aardvark Quest")).toBeNull();
    expect(document.querySelector("img[src*='70p']")).toBeNull();
  });

  it("Home shows the empty state when only owned, not installed, games exist", async () => {
    fake([{ ...game("70", "Aardvark Quest", 5000), installed: false }]);
    render(<App />);
    expect(await screen.findByText("No games installed yet")).toBeTruthy();
    expect(screen.queryByText("Aardvark Quest")).toBeNull();
  });

  it("an empty library with signedIn:false focuses Connect Steam", async () => {
    fake([], { installed: true, signedIn: false, running: false });
    render(<App />);
    await waitFor(() => expect(focused()?.textContent).toBe("Connect Steam"));
    press("accept");
    expect(api.connectSteam).toHaveBeenCalled();
    await waitFor(() => expect(api.steamState).toHaveBeenCalledTimes(2));
  });

  it("after Connect Steam resolves the library is read again", async () => {
    fake([], { installed: true, signedIn: false, running: false });
    render(<App />);
    await waitFor(() => expect(focused()?.textContent).toBe("Connect Steam"));
    const before = api.library.mock.calls.length;
    api.library.mockResolvedValue(GAMES);
    api.steamState.mockResolvedValue({ installed: true, signedIn: true, running: true });
    press("accept");
    await waitFor(() => expect(api.library.mock.calls.length).toBe(before + 1));
    expect(await screen.findByRole("heading", { name: "Portal 2" })).toBeTruthy();
  });

  it("Steam not installed: a message only", async () => {
    fake([], { installed: false, signedIn: false, running: false });
    render(<App />);
    await screen.findByText(/Steam isn’t installed/);
    expect(screen.queryByRole("button", { name: "Connect Steam" })).toBeNull();
  });

  it("Settings: accent swatches persist to localStorage and set --accent; shows the release version", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "tabNext", "tabNext");
    expect(await screen.findByText("0.1.0")).toBeTruthy();
    const swatches = screen.getAllByTestId("swatch");
    expect(swatches).toHaveLength(6);
    expect(swatches[0].getAttribute("data-color")).toBe("#5E9CFF");
    expect(focused()).toBe(swatches[0]);
    press("right", "accept");
    const c = swatches[1].getAttribute("data-color")!;
    expect(localStorage.getItem("atrium.accent")).toBe(c);
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe(c);
  });

  it("Settings: Connect Steam shows when installed and not signed in", async () => {
    fake(GAMES, { installed: true, signedIn: false, running: true });
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "tabNext", "tabNext");
    expect(focused()?.textContent).toBe("Connect Steam");
    press("accept");
    expect(api.connectSteam).toHaveBeenCalled();
  });

  it("artwork that fails to load falls back to an initials tile", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext");
    const img = screen.getAllByTestId("game-card")[0].querySelector("img")!;
    fireEvent.error(img);
    expect(screen.getAllByTestId("game-card")[0].querySelector("img")).toBeNull();
    expect(screen.getAllByTestId("game-card")[0].textContent).toContain("CS");
  });

  it("top bar shows battery percent with charging state", async () => {
    render(<App />);
    expect(await screen.findByText("76%")).toBeTruthy();
    expect(screen.getByLabelText(/Battery 76%, charging/)).toBeTruthy();
  });

  describe("updates", () => {
    const toSettings = async () => {
      await screen.findByRole("heading", { name: "Portal 2" });
      press("tabNext", "tabNext", "tabNext");
    };

    it("downloaded: Home banner, accept opens Settings on Updates, Restart to update restarts", async () => {
      updateState = { kind: "downloaded", current: CUR, next: NEXT };
      changes = [{ sha: "84e5010", title: "Faster boot", date: "2026-12-16T00:00:00Z" }];
      render(<App />);
      const banner = await screen.findByText(/Update ready, restart to apply/);
      expect(banner).toBeTruthy();
      expect(focused()?.textContent).toBe("Play");   // the banner never steals the primary focus
      press("up");
      expect(focused()?.textContent).toContain("Update ready");
      press("accept");
      expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
      await waitFor(() => expect(focused()?.textContent).toBe("Restart to update"));
      expect(await screen.findByText("Faster boot")).toBeTruthy();
      expect(api.changelog).toHaveBeenCalledWith("1111111", "84e5010");
      press("accept");
      expect(api.restartToUpdate).toHaveBeenCalled();
    });

    it("no banner when up to date", async () => {
      render(<App />);
      await screen.findByRole("heading", { name: "Portal 2" });
      expect(screen.queryByText(/Update ready/)).toBeNull();
    });

    it("up to date: shows the version and Check for updates calls checkForUpdates", async () => {
      render(<App />);
      await toSettings();
      expect(await screen.findByText("20261215.1111111")).toBeTruthy();
      const btn = await screen.findByRole("button", { name: "Check for updates" });
      fireEvent.click(btn);
      expect(api.checkForUpdates).toHaveBeenCalled();
    });

    it("available: shows Download and clicking it calls downloadUpdate", async () => {
      updateState = { kind: "available", current: CUR, next: NEXT };
      render(<App />);
      await toSettings();
      const btn = await screen.findByRole("button", { name: "Download" });
      fireEvent.click(btn);
      expect(api.downloadUpdate).toHaveBeenCalled();
      expect(screen.queryByText(/Update ready/)).toBeNull();
    });

    it("error: shows the message", async () => {
      updateState = { kind: "error", current: CUR, message: "Couldn't reach GitHub" };
      render(<App />);
      await toSettings();
      expect(await screen.findByText(/Couldn't check for updates/)).toBeTruthy();
      expect(screen.getByText(/Couldn't reach GitHub/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Check for updates" })).toBeTruthy();
    });

    it("a failed IPC call becomes an error line, never an endless spinner", async () => {
      render(<App />);
      await toSettings();
      api.checkForUpdates.mockRejectedValueOnce(new Error("ipc down"));
      fireEvent.click(await screen.findByRole("button", { name: "Check for updates" }));
      expect(await screen.findByText(/ipc down/)).toBeTruthy();
    });

    it("polls updateStatus at start and every 30 minutes", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        render(<App />);
        expect(api.updateStatus).toHaveBeenCalledTimes(1);
        act(() => { vi.advanceTimersByTime(30 * 60_000); });
        expect(api.updateStatus).toHaveBeenCalledTimes(2);
      } finally { vi.useRealTimers(); }
    });
  });
});

describe("App while Steam sign-in is open (N1)", () => {
  const NOTICE = /Sign in to Steam in the window above/;
  let resolveConnect!: () => void, rejectConnect!: (e: unknown) => void;
  const pend = () => {
    api.connectSteam.mockImplementation(() => new Promise<void>((res, rej) => { resolveConnect = res; rejectConnect = rej; }));
  };
  const startPending = async () => {
    fake([], { installed: true, signedIn: false, running: false });
    pend();
    render(<App />);
    await waitFor(() => expect(focused()?.textContent).toBe("Connect Steam"));
    press("accept");
    await screen.findByText(NOTICE);
  };

  it("ignores accept / down / quick / tabNext while connectSteam is pending", async () => {
    fake(GAMES, { installed: true, signedIn: false, running: false });
    pend();
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    // Open Settings and press its Connect Steam row via the real path.
    press("tabNext", "tabNext", "tabNext");
    await waitFor(() => expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true"));
    const connectBtn = await screen.findAllByText("Connect Steam");
    fireEvent.click(connectBtn[0]);
    await screen.findByText(NOTICE);
    const before = document.querySelector("[data-focused='true']");
    press("accept", "down", "quick", "tabPrev", "home", "up");
    expect(api.launch).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Quick Menu" })).toBeNull();
    expect(api.connectSteam).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-focused='true']")).toBe(before);
    await act(async () => { resolveConnect(); });
  });

  it("shows the notice while pending and removes it after resolve", async () => {
    await startPending();
    expect(screen.getByText(/Press Home to cancel/)).toBeTruthy();
    await act(async () => { resolveConnect(); });
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
  });

  it("accepts input again and reloads state and library after resolve", async () => {
    await startPending();
    const libs = api.library.mock.calls.length, st = api.steamState.mock.calls.length;
    await act(async () => { resolveConnect(); });
    await waitFor(() => expect(api.library.mock.calls.length).toBeGreaterThan(libs));
    expect(api.steamState.mock.calls.length).toBeGreaterThan(st);
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Library" }).getAttribute("aria-selected")).toBe("true");
  });

  it("accepts input again after reject", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await startPending();
    await act(async () => { rejectConnect(new Error("boom")); });
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Library" }).getAttribute("aria-selected")).toBe("true");
    err.mockRestore();
  });
});

describe("Steam library: filters, install, connect", () => {
  const owned = (id: string, title: string): Game => ({ ...game(id, title), installed: false, sizeBytes: undefined, lastPlayed: undefined });
  const MIXED = () => [game("400", "Portal", 1000), owned("70", "Aardvark Quest"), owned("90", "Zebra Run")];
  const toLibrary = async () => { render(<App />); await screen.findByRole("heading", { name: "Portal" }); press("tabNext"); };

  it("filter chips show all, installed and not installed", async () => {
    fake(MIXED());
    await toLibrary();
    expect(screen.getAllByTestId("filter-chip").map((c) => c.textContent)).toEqual(["All", "Installed", "Not installed"]);
    expect(screen.getAllByTestId("game-card")).toHaveLength(3);
    expect(screen.getByText("3 games")).toBeTruthy();
    press("up");
    expect(focused()?.textContent).toBe("All");
    press("right", "accept");
    expect(screen.getAllByTestId("game-card")).toHaveLength(1);
    expect(screen.getByText("1 game")).toBeTruthy();
    press("right", "accept");
    expect(screen.getAllByTestId("game-card")).toHaveLength(2);
    expect(screen.getByText("2 games")).toBeTruthy();
    expect(screen.getAllByText("Not installed").length).toBeGreaterThanOrEqual(2);
  });

  it("cards load art lazily", async () => {
    fake(MIXED());
    await toLibrary();
    const imgs = document.querySelectorAll("[data-testid='game-card'] img");
    expect(imgs.length).toBe(3);
    imgs.forEach((i) => expect(i.getAttribute("loading")).toBe("lazy"));
  });

  const openOwned = async () => {
    fake(MIXED());
    await toLibrary();
    press("down", "accept"); // first card alphabetically: Aardvark Quest
    expect(screen.getByTestId("game-page").textContent).toContain("Aardvark Quest");
  };

  it("not installed game page shows Install and queues it", async () => {
    await openOwned();
    expect(focused()?.textContent).toBe("Install");
    press("accept");
    expect(api.install).toHaveBeenCalledWith("steam:70");
    await screen.findByText("Queued — see Downloads");
  });

  it("an install Steam never started (dialog cancelled) says so instead of Queued", async () => {
    await openOwned();
    api.install.mockResolvedValue("notStarted");
    press("accept");
    await screen.findByText("The download didn't start. Press Install to try again.");
    expect(screen.queryByText("Queued — see Downloads")).toBeNull();
  });

  it("install errors say the download could not start", async () => {
    await openOwned();
    api.install.mockRejectedValue(new Error("boom"));
    press("accept");
    await screen.findByText("Couldn't start the download.");
  });

  it("a downloading game shows its progress and a link to Downloads", async () => {
    fake(MIXED());
    api.downloads.mockResolvedValue({ drives: [], items: [{ gameId: "steam:70", store: "steam", title: "Aardvark Quest",
      state: "downloading", bytesDone: 420, bytesTotal: 1000, bytesPerSec: 5 }] });
    await toLibrary();
    press("down", "accept");
    await screen.findByText("Downloading 42%");
    expect(focused()?.textContent).toBe("View downloads");
    press("accept");
    expect(screen.queryByTestId("game-page")).toBeNull();
    expect(screen.getByRole("tab", { name: "Downloads" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("downloads")).toBeTruthy();
  });

  it("see all your Steam games connects the library and reloads", async () => {
    fake([game("400", "Portal", 1000)]);
    api.connectSteamLibrary.mockResolvedValue(true);
    await toLibrary();
    const before = api.library.mock.calls.length;
    await waitFor(() => expect(api.steamLibraryState).toHaveBeenCalled());
    press("up", "up", "right"); // cards -> chips -> search -> See all
    expect(focused()?.textContent).toBe("See all your Steam games");
    press("accept");
    expect(api.connectSteamLibrary).toHaveBeenCalled();
    await waitFor(() => expect(api.library.mock.calls.length).toBe(before + 1));
    await waitFor(() => expect(api.steamLibraryState.mock.calls.length).toBe(2));
  });

  it("input still works while install is pending, and repeat presses install once", async () => {
    await openOwned();
    let release!: (r: "queued") => void;
    api.install.mockImplementation(() => new Promise((res) => { release = res; }));
    press("accept", "accept", "accept");
    expect(api.install).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Starting download…")).toBeTruthy();
    press("back");
    expect(screen.queryByTestId("game-page")).toBeNull();
    await act(async () => { release("queued"); });
  });

  it("a finished download swaps the page to the installed game with Play", async () => {
    fake(MIXED());
    const done = { gameId: "steam:70", store: "steam", title: "Aardvark Quest", state: "done", bytesDone: 1, bytesTotal: 1, bytesPerSec: null };
    api.downloads.mockResolvedValue({ drives: [], items: [done] });
    await toLibrary();
    api.library.mockResolvedValue([game("400", "Portal", 1000), game("70", "Aardvark Quest"), owned("90", "Zebra Run")]);
    press("down", "accept");
    await waitFor(() => expect(focused()?.textContent).toBe("Play"));
    const calls = api.downloads.mock.calls.length;
    await new Promise((r) => setTimeout(r, 1200));
    expect(api.downloads.mock.calls.length).toBe(calls);
  });

  it("Accept on the Downloads placeholder does nothing", async () => {
    fake(MIXED());
    api.downloads.mockResolvedValue({ drives: [], items: [{ gameId: "steam:70", store: "steam", title: "A", state: "downloading", bytesDone: 1, bytesTotal: 2, bytesPerSec: 1 }] });
    await toLibrary();
    press("down", "accept");
    await screen.findByText("Downloading 50%");
    press("accept"); // View downloads
    api.launch.mockClear();
    press("accept");
    expect(api.launch).not.toHaveBeenCalled();
    expect(screen.queryByTestId("game-page")).toBeNull();
  });

  it("settings offers Library Connect only when Steam is signed in", async () => {
    fake(GAMES, { installed: true, signedIn: false, running: false });
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "tabNext", "tabNext");
    await screen.findByText("Sign in to Steam first.");
  });

  it("settings shows the Steam library row; Disconnect asks for a second press", async () => {
    fake();
    api.steamLibraryState.mockResolvedValue({ connected: true, expired: false, lastSync: Date.now() - 300_000 });
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "tabNext", "tabNext");
    await screen.findByText(/Connected · Synced 5 minutes ago/);
    press("up");
    expect(focused()?.textContent).toBe("Disconnect");
    press("accept");
    expect(api.disconnectSteamLibrary).not.toHaveBeenCalled();
    expect(focused()?.textContent).toBe("Press again to disconnect");
    press("down"); // moving away cancels
    press("up");
    expect(focused()?.textContent).toBe("Disconnect");
    api.steamLibraryState.mockResolvedValue({ connected: false, expired: false, lastSync: null });
    press("accept", "accept");
    expect(api.disconnectSteamLibrary).toHaveBeenCalledTimes(1);
    await screen.findByText("Not connected");
    expect(screen.getByText("Connect")).toBeTruthy();
  });

  it("an expired Steam web session shows Reconnect in Settings, keeping the last sync time (finding 1)", async () => {
    fake();
    api.steamLibraryState.mockResolvedValue({ connected: false, expired: true, lastSync: Date.now() - 2 * 86_400_000 });
    api.connectSteamLibrary.mockResolvedValue(true);
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    press("tabNext", "tabNext", "tabNext");
    await screen.findByText(/Sign-in expired · Synced 2 days ago/);
    press("up");
    expect(focused()?.textContent).toBe("Reconnect");
    press("accept");
    expect(api.connectSteamLibrary).toHaveBeenCalledTimes(1);
    expect(api.disconnectSteamLibrary).not.toHaveBeenCalled();
  });

  it("an expired Steam web session keeps the owned games in the Library and offers Reconnect there (finding 1)", async () => {
    fake(MIXED());
    api.steamLibraryState.mockResolvedValue({ connected: false, expired: true, lastSync: Date.now() - 86_400_000 });
    await toLibrary();
    await waitFor(() => expect(screen.getByText("Reconnect")).toBeTruthy());
    expect(screen.getAllByTestId("game-card")).toHaveLength(3);
    expect(screen.queryByText("See all your Steam games")).toBeNull();
    press("up", "up", "right");
    expect(focused()?.textContent).toBe("Reconnect");
    press("accept");
    expect(api.connectSteamLibrary).toHaveBeenCalledTimes(1);
  });
});

describe("background library updates and framed Steam windows (findings 5, 6)", () => {
  it("libraryChanged reloads the library and the Steam library state", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    expect(libraryChangedCb).toBeTruthy();
    const libs = api.library.mock.calls.length, st = api.steamLibraryState.mock.calls.length;
    await act(async () => { libraryChangedCb!(); });
    await waitFor(() => expect(api.library.mock.calls.length).toBe(libs + 1));
    expect(api.steamLibraryState.mock.calls.length).toBe(st + 1);
  });

  it("after the web sign-in input works at once and a quiet line says the games are loading until libraryChanged", async () => {
    fake([game("400", "Portal", 1000)]);
    api.connectSteamLibrary.mockResolvedValue(true);
    render(<App />);
    await screen.findByRole("heading", { name: "Portal" });
    press("tabNext");
    await waitFor(() => expect(api.steamLibraryState).toHaveBeenCalled());
    press("up", "up", "right", "accept"); // See all your Steam games
    await screen.findByText("Loading your Steam games…");
    expect(screen.queryByText(/Sign in to Steam in the window above/)).toBeNull();
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Downloads" }).getAttribute("aria-selected")).toBe("true");
    await act(async () => { libraryChangedCb!(); });
    await waitFor(() => expect(screen.queryByText("Loading your Steam games…")).toBeNull());
  });

  it("while Steam's install window opens the launcher says so, Home cancels, and input is ignored until it is gone", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    act(() => { busyCb!({ flow: "installDialog", phase: "opening" }); });
    expect(screen.getByText("Opening Steam’s install window…")).toBeTruthy();
    expect(screen.getByText("Press Home to cancel.")).toBeTruthy();
    press("accept", "tabNext");
    expect(api.launch).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Home" }).getAttribute("aria-selected")).toBe("true");
    act(() => { busyCb!({ flow: "installDialog", phase: "open" }); });
    expect(screen.getByText("Finish in Steam’s window above.")).toBeTruthy();
    act(() => { busyCb!(null); });
    expect(screen.queryByText("Press Home to cancel.")).toBeNull();
    press("tabNext");
    expect(screen.getByRole("tab", { name: "Library" }).getAttribute("aria-selected")).toBe("true");
  });

  it("while Steam's sign-in opens the launcher says Opening Steam…", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Portal 2" });
    act(() => { busyCb!({ flow: "signIn", phase: "opening" }); });
    expect(screen.getByText("Opening Steam…")).toBeTruthy();
    act(() => { busyCb!({ flow: "signIn", phase: "open" }); });
    expect(screen.getByText("Sign in to Steam in the window above.")).toBeTruthy();
  });
});
