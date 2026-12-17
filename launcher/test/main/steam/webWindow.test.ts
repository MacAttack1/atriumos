import { describe, it, expect, vi, afterEach } from "vitest";


const h = vi.hoisted(() => ({ windows: [] as Array<{ emit(e: string, ...a: unknown[]): boolean; webContents: { emit(e: string, ...a: unknown[]): boolean }; close: ReturnType<typeof vi.fn>; destroyed: boolean }> }));

vi.mock("electron", async () => {
  const { EventEmitter: EE } = await import("node:events");
  class FakeWindow extends EE {
    destroyed = false;
    webContents = Object.assign(new EE(), { setWindowOpenHandler: () => {} });
    close = vi.fn(() => { if (this.destroyed) return; this.destroyed = true; this.emit("closed"); });
    constructor() { super(); h.windows.push(this as never); }
    isDestroyed() { return this.destroyed; }
    loadURL() { return Promise.resolve(); }
    getNativeWindowHandle() { const b = Buffer.alloc(4); b.writeUInt32LE(5); return b; }
  }
  const ses = Object.assign(new EE(), {
    setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {},
    cookies: { get: async () => [] },
  });
  return { BrowserWindow: FakeWindow, session: { fromPartition: () => ses } };
});
const { isSteamUrl, openSteamWebSignIn } = await import("../../../src/main/steam/webWindow");

afterEach(() => { vi.useRealTimers(); h.windows.length = 0; });

describe("isSteamUrl", () => {
  it("allows only Steam's https hosts", () => {
    expect(isSteamUrl("https://store.steampowered.com/login/")).toBe(true);
    expect(isSteamUrl("https://login.steampowered.com/jwt/finalizelogin")).toBe(true);
    expect(isSteamUrl("https://steamcommunity.com/login/home/")).toBe(true);
    expect(isSteamUrl("http://store.steampowered.com/")).toBe(false);
    expect(isSteamUrl("https://steampowered.com.evil.example/")).toBe(false);
    expect(isSteamUrl("https://evilsteampowered.com/")).toBe(false);
    expect(isSteamUrl("not a url")).toBe(false);
  });
});

describe("openSteamWebSignIn", () => {
  it("a crashed sign-in page closes the window and reports no sign-in", async () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = await openSteamWebSignIn();
    const win = h.windows[0];
    win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
    let result: boolean | undefined;
    void w.done.then((ok) => { result = ok; });
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toBe(false);
    expect(win.close).toHaveBeenCalled();
    err.mockRestore();
  });
});
