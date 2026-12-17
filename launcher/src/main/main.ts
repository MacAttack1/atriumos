import { app, BrowserWindow, ipcMain } from "electron";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "./exec";
import { spawnDetached } from "./steam/client";
import { openSteamWebSignIn, steamWebAccess } from "./steam/webWindow";
import { claimSingleInstance, hardenWindow, windowOptions } from "./window";
import { wireServices } from "./wire";

/** GitHub API read with a 10 s timeout; rejects on any non-2xx. */
async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res.json();
}

// A stray error must never become Electron's modal "JavaScript error" dialog, which a controller can't dismiss.
process.on("uncaughtException", (e) => console.error("atrium: uncaught exception", e));
process.on("unhandledRejection", (e) => console.error("atrium: unhandled rejection", e));

function createWindow(): void {
  const win = new BrowserWindow(windowOptions(path.join(__dirname, "preload.js")));
  hardenWindow(win);
  // Registers the IPC handlers without waiting on D-Bus; InputPlumber is connected in start().
  const wired = wireServices(win, {
    ipcMain,
    run,
    display: process.env.DISPLAY,
    homedir: os.homedir(),
    exists: existsSync,
    spawnDetached,
    fetchJson,
    userData: app.getPath("userData"),
    steamWeb: steamWebAccess,
    openSteamWebSignIn,
    createBus: async () => (await import("dbus-next")).systemBus() as never,
  });
  win.once("ready-to-show", () => { void wired.start(); });
  win.on("closed", () => wired.stop());
  win.loadFile(path.join(__dirname, "../renderer/index.html")).catch((e) => console.error("atrium: loadFile failed", e));
}

if (claimSingleInstance(app)) app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
