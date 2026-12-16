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
