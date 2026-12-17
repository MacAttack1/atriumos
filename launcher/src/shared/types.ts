export const APP_NAME = "AtriumOS";
export type Store = "steam";                      // more stores in Plan 3
export interface GameArt { portrait: string; hero: string; logo?: string }
export interface Game { id: string /* "steam:620" */; store: Store; appId: string; title: string;
  installed: boolean; sizeBytes?: number; lastPlayed?: number /* unix s */; art: GameArt }
export type InputAction = "up"|"down"|"left"|"right"|"accept"|"back"|"home"|"quick"|"tabPrev"|"tabNext"|"action"|"context";
/** launching.steamRestarting: the launch waits for a Steam restart (after an Install) to finish first. */
export type SessionState = { kind: "home" } | { kind: "launching"; gameId: string; since: number; steamRestarting?: true }
  | { kind: "inGame"; gameId: string }
  /** quick: opened by the in-game Quick Menu chord, so the renderer opens the Quick Menu over the panel. */
  | { kind: "overlay"; gameId: string; quick?: true };
export interface SystemStatus { batteryPercent: number|null; charging: boolean; wifiConnected: boolean;
  wifiSsid: string|null; brightness: number|null /* 0-100 */; volume: number|null /* 0-100 */;
  muted: boolean; bluetoothOn: boolean|null; powerProfile: "power-saver"|"balanced"|"performance"|null }
/**
 * A Steam window the launcher frames above itself, while it is being opened or once it is open;
 * null when there is none. Input goes to that window (or cancels it), never to the launcher page.
 */
export type BusyState = { flow: "signIn" | "webSignIn" | "installDialog"; phase: "opening" | "open" } | null;
export interface ReleaseInfo { name: string; version: string }
export interface SteamState { installed: boolean; signedIn: boolean; running: boolean }
export interface OsVersion { version: string|null; digest: string; timestamp: string|null; revision: string|null }
export type UpdateState =
  | { kind: "upToDate"; current: OsVersion; checkedAt: number }
  | { kind: "available"; current: OsVersion; next: OsVersion }
  | { kind: "downloaded"; current: OsVersion; next: OsVersion }   // staged; applies on restart
  | { kind: "busy"; current: OsVersion|null }
  | { kind: "error"; current: OsVersion|null; message: string };
export interface ChangeEntry { sha: string; title: string; date: string }
export interface AtriumApi {
  library(): Promise<Game[]>; launch(gameId: string): Promise<void>; closeGame(): Promise<void>; resume(): Promise<void>;
  steamState(): Promise<SteamState>; connectSteam(): Promise<void>;
  system(): Promise<SystemStatus>; setBrightness(v: number): Promise<void>; setVolume(v: number): Promise<void>;
  setMuted(m: boolean): Promise<void>; setWifi(on: boolean): Promise<void>; setBluetooth(on: boolean): Promise<void>;
  setPowerProfile(p: NonNullable<SystemStatus["powerProfile"]>): Promise<void>;
  power(action: "sleep"|"restart"|"shutdown"|"desktop"): Promise<void>;
  /** NAME/VERSION from /usr/share/atriumos/release; null when unreadable. */
  release(): Promise<ReleaseInfo|null>;
  /** The current session, for a renderer that mounts or reloads mid-game. */
  session(): Promise<SessionState>;
  /** Tells the main process a modal (Quick Menu) is open over the in-game panel, so `back` stays in the renderer. */
  quickMenu(open: boolean): Promise<void>;
  updateStatus(): Promise<UpdateState>; checkForUpdates(): Promise<UpdateState>;
  downloadUpdate(): Promise<UpdateState>; changelog(from: string, to: string): Promise<ChangeEntry[]>;
  /** Restarts the device (systemctl reboot) so a downloaded update applies. */
  restartToUpdate(): Promise<void>;
  /** Whether the Steam web sign-in (for owned games) is active, and when the owned list was last fetched. */
  steamLibraryState(): Promise<SteamLibraryState>;
  /** Shows Steam's web sign-in; true once signed in (the owned list is fetched before it resolves). */
  connectSteamLibrary(): Promise<boolean>;
  /** Signs the Steam web session out and forgets the owned list; installed games stay. */
  disconnectSteamLibrary(): Promise<void>;
  /** Installs an owned Steam game through the hidden client; rejects for unknown or installed games. */
  install(gameId: string): Promise<InstallResult>;
  downloads(): Promise<DownloadsSnapshot>;
  onInput(cb: (a: InputAction) => void): () => void; onSession(cb: (s: SessionState) => void): () => void;
  /** The library changed in the background (owned list fetched or changed, web session expired, a download finished). */
  onLibraryChanged(cb: () => void): () => void;
  /** A Steam window is being opened or is framed above the launcher; null once it is gone. */
  onBusy(cb: (b: BusyState) => void): () => void;
}
export const IPC = { library:"library", launch:"launch", closeGame:"closeGame", steamState:"steamState",
  connectSteam:"connectSteam", system:"system", setBrightness:"setBrightness", setVolume:"setVolume",
  setMuted:"setMuted", setWifi:"setWifi", setBluetooth:"setBluetooth", setPowerProfile:"setPowerProfile",
  power:"power", resume:"resume", release:"release", getSession:"getSession", quickMenu:"quickMenu",
  updateStatus:"updateStatus", checkForUpdates:"checkForUpdates", downloadUpdate:"downloadUpdate", changelog:"changelog",
  restartToUpdate:"restartToUpdate", steamLibraryState:"steamLibraryState", connectSteamLibrary:"connectSteamLibrary",
  disconnectSteamLibrary:"disconnectSteamLibrary", install:"install", downloads:"downloads",
  input:"input", session:"session", libraryChanged:"libraryChanged", busy:"busy" } as const;
/**
 * connected: the Steam web session works. expired: it stopped working (or its cookie is gone) while an
 * owned list is still cached; the library keeps that list and offers Reconnect. lastSync: when the owned
 * list was last fetched, in ms (Date.now()), or null when nothing is cached.
 */
export interface SteamLibraryState { connected: boolean; expired: boolean; lastSync: number | null }
/** notStarted: Steam never took the download (its dialog was cancelled, timed out or could not be shown). */
export type InstallResult = "queued" | "dialog" | "alreadyQueued" | "notStarted";

export type DownloadState = "queued" | "downloading" | "paused" | "done" | "failed";
export interface DownloadItem { gameId: string; store: Store; title: string; state: DownloadState;
  bytesDone: number; bytesTotal: number | null; bytesPerSec: number | null }
export interface Drive { path: string; label: string; freeBytes: number; totalBytes: number }
export interface DownloadsSnapshot { items: DownloadItem[]; drives: Drive[] }
