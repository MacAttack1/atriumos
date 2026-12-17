import { contextBridge, ipcRenderer } from "electron";
import type { AtriumApi, BusyState, InputAction, SessionState } from "../shared/types";

// Sandboxed preloads cannot require local files at runtime, so the channel
// names are inlined here. Keep in sync with IPC in src/shared/types.ts.
const CH = {
  library: "library", launch: "launch", closeGame: "closeGame", steamState: "steamState",
  connectSteam: "connectSteam", system: "system", setBrightness: "setBrightness", setVolume: "setVolume",
  setMuted: "setMuted", setWifi: "setWifi", setBluetooth: "setBluetooth", setPowerProfile: "setPowerProfile",
  power: "power", resume: "resume", release: "release", getSession: "getSession", quickMenu: "quickMenu",
  updateStatus: "updateStatus", checkForUpdates: "checkForUpdates", downloadUpdate: "downloadUpdate", changelog: "changelog",
  restartToUpdate: "restartToUpdate", steamLibraryState: "steamLibraryState", connectSteamLibrary: "connectSteamLibrary",
  disconnectSteamLibrary: "disconnectSteamLibrary", install: "install", downloads: "downloads",
  input: "input", session: "session", libraryChanged: "libraryChanged", busy: "busy",
} as const;

const api: AtriumApi = {
  library: () => ipcRenderer.invoke(CH.library),
  launch: (gameId) => ipcRenderer.invoke(CH.launch, gameId),
  closeGame: () => ipcRenderer.invoke(CH.closeGame),
  resume: () => ipcRenderer.invoke(CH.resume),
  steamState: () => ipcRenderer.invoke(CH.steamState),
  connectSteam: () => ipcRenderer.invoke(CH.connectSteam),
  system: () => ipcRenderer.invoke(CH.system),
  setBrightness: (v) => ipcRenderer.invoke(CH.setBrightness, v),
  setVolume: (v) => ipcRenderer.invoke(CH.setVolume, v),
  setMuted: (m) => ipcRenderer.invoke(CH.setMuted, m),
  setWifi: (on) => ipcRenderer.invoke(CH.setWifi, on),
  setBluetooth: (on) => ipcRenderer.invoke(CH.setBluetooth, on),
  setPowerProfile: (p) => ipcRenderer.invoke(CH.setPowerProfile, p),
  power: (action) => ipcRenderer.invoke(CH.power, action),
  release: () => ipcRenderer.invoke(CH.release),
  session: () => ipcRenderer.invoke(CH.getSession),
  quickMenu: (open) => ipcRenderer.invoke(CH.quickMenu, open),
  updateStatus: () => ipcRenderer.invoke(CH.updateStatus),
  checkForUpdates: () => ipcRenderer.invoke(CH.checkForUpdates),
  downloadUpdate: () => ipcRenderer.invoke(CH.downloadUpdate),
  changelog: (from, to) => ipcRenderer.invoke(CH.changelog, from, to),
  restartToUpdate: () => ipcRenderer.invoke(CH.restartToUpdate),
  steamLibraryState: () => ipcRenderer.invoke(CH.steamLibraryState),
  connectSteamLibrary: () => ipcRenderer.invoke(CH.connectSteamLibrary),
  disconnectSteamLibrary: () => ipcRenderer.invoke(CH.disconnectSteamLibrary),
  install: (gameId) => ipcRenderer.invoke(CH.install, gameId),
  downloads: () => ipcRenderer.invoke(CH.downloads),
  onInput: (cb) => {
    const h = (_e: unknown, a: InputAction) => cb(a);
    ipcRenderer.on(CH.input, h);
    return () => { ipcRenderer.removeListener(CH.input, h); };
  },
  onSession: (cb) => {
    const h = (_e: unknown, s: SessionState) => cb(s);
    ipcRenderer.on(CH.session, h);
    return () => { ipcRenderer.removeListener(CH.session, h); };
  },
  onLibraryChanged: (cb) => {
    const h = () => cb();
    ipcRenderer.on(CH.libraryChanged, h);
    return () => { ipcRenderer.removeListener(CH.libraryChanged, h); };
  },
  onBusy: (cb) => {
    const h = (_e: unknown, b: BusyState) => cb(b);
    ipcRenderer.on(CH.busy, h);
    return () => { ipcRenderer.removeListener(CH.busy, h); };
  },
};

contextBridge.exposeInMainWorld("atrium", api);

declare global {
  interface Window { atrium: AtriumApi }
}
