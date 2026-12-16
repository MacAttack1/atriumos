import { describe, it, expect, vi } from "vitest";
import { windowOptions, hardenWindow, claimSingleInstance } from "../../src/main/window";

describe("windowOptions", () => {
  it("is a frameless, full-screen, transparent window so the game shows behind the overlay", () => {
    const o = windowOptions("/x/preload.js");
    expect(o.transparent).toBe(true);
    expect(o.backgroundColor).toBe("#00000000");
    expect(o.frame).toBe(false);
    expect(o.fullscreen).toBe(true);
    expect(o.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, preload: "/x/preload.js" });
  });
});

describe("hardenWindow / claimSingleInstance (M3)", () => {
  function fakeWin() {
    const handlers = new Map<string, (...a: any[]) => void>();
    let openHandler: (() => { action: string }) | null = null;
    const webContents = {
      on: vi.fn((ev: string, cb: (...a: any[]) => void) => { handlers.set(ev, cb); }),
      setWindowOpenHandler: vi.fn((h: () => { action: string }) => { openHandler = h; }),
      reload: vi.fn(),
    };
    return { win: { webContents }, handlers, open: () => openHandler?.() };
  }

  it("blocks navigation away from the launcher page and window.open", () => {
    const f = fakeWin();
    hardenWindow(f.win);
    const e = { preventDefault: vi.fn() };
    f.handlers.get("will-navigate")!(e, "https://example.com");
    expect(e.preventDefault).toHaveBeenCalled();
    expect(f.open()).toEqual({ action: "deny" });
  });

  it("reloads the renderer after it crashes instead of leaving a dead window", () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const f = fakeWin();
    hardenWindow(f.win);
    f.handlers.get("render-process-gone")!({}, { reason: "crashed" });
    vi.advanceTimersByTime(1000);
    expect(f.win.webContents.reload).toHaveBeenCalledTimes(1);
    err.mockRestore();
    vi.useRealTimers();
  });

  it("a second launcher instance quits", () => {
    const quit = vi.fn();
    expect(claimSingleInstance({ requestSingleInstanceLock: () => false, quit })).toBe(false);
    expect(quit).toHaveBeenCalled();
    const quit2 = vi.fn();
    expect(claimSingleInstance({ requestSingleInstanceLock: () => true, quit: quit2 })).toBe(true);
    expect(quit2).not.toHaveBeenCalled();
  });
});
