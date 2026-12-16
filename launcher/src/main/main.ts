import { app, BrowserWindow, ipcMain } from "electron";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "./exec";
import { spawnDetached } from "./steam/client";
import { wireServices } from "./wire";

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    frame: false,
    fullscreen: true,
    backgroundColor: "#0E1014",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });
  const wired = await wireServices(win, {
    ipcMain,
    run,
    display: process.env.DISPLAY,
    homedir: os.homedir(),
    exists: existsSync,
    spawnDetached,
    createBus: async () => (await import("dbus-next")).systemBus() as never,
  });
  win.once("ready-to-show", () => { void wired.start(); });
  win.on("closed", () => wired.stop());
  void win.loadFile(path.join(__dirname, "../renderer/index.html"));
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
