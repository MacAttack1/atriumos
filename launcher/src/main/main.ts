import { app, BrowserWindow, ipcMain } from "electron";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "./exec";
import { spawnDetached } from "./steam/client";
import { windowOptions } from "./window";
import { wireServices } from "./wire";

/** GitHub API read with a 10 s timeout; rejects on any non-2xx. */
async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res.json();
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow(windowOptions(path.join(__dirname, "preload.js")));
  const wired = await wireServices(win, {
    ipcMain,
    run,
    display: process.env.DISPLAY,
    homedir: os.homedir(),
    exists: existsSync,
    spawnDetached,
    fetchJson,
    createBus: async () => (await import("dbus-next")).systemBus() as never,
  });
  win.once("ready-to-show", () => { void wired.start(); });
  win.on("closed", () => wired.stop());
  void win.loadFile(path.join(__dirname, "../renderer/index.html"));
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
