import type { BrowserWindowConstructorOptions } from "electron";

/**
 * The launcher window. It is transparent (ARGB) so that, as gamescope's overlay over a running
 * game, only the in-game panel and its scrim draw and the game stays visible behind them.
 * Every other screen paints its own opaque #0E1014 background in the renderer.
 * The X11 ARGB visual also needs Chromium's --enable-transparent-visuals (set in /usr/bin/atrium-launcher).
 */
export function windowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  return {
    frame: false,
    fullscreen: true,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      preload: preloadPath,
    },
  };
}

/** The parts of a BrowserWindow that hardenWindow touches. */
export interface HardenableWindow {
  webContents: {
    on(event: "will-navigate", cb: (e: { preventDefault(): void }, url: string) => void): unknown;
    on(event: "render-process-gone", cb: (e: unknown, details: { reason: string }) => void): unknown;
    setWindowOpenHandler(h: () => { action: "deny" }): void;
    reload(): void;
  };
}

const RELOAD_AFTER_CRASH_MS = 1000;

/**
 * The launcher only ever shows its own page: navigation and new windows are refused. A crashed
 * renderer would leave a dead (transparent) full-screen window with no way out, so it is reloaded.
 */
export function hardenWindow(win: HardenableWindow): void {
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("render-process-gone", (_e, details) => {
    console.error("atrium: renderer gone, reloading", details.reason);
    setTimeout(() => win.webContents.reload(), RELOAD_AFTER_CRASH_MS);
  });
}

/** One launcher at a time: a second instance quits at once. Returns whether this one may run. */
export function claimSingleInstance(app: { requestSingleInstanceLock(): boolean; quit(): void }): boolean {
  if (app.requestSingleInstanceLock()) return true;
  app.quit();
  return false;
}
