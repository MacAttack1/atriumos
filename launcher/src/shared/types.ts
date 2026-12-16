export const APP_NAME = "AtriumOS";
export type Store = "steam";                      // more stores in Plan 3
export interface GameArt { portrait: string; hero: string; logo?: string }
export interface Game { id: string /* "steam:620" */; store: Store; appId: string; title: string;
  installed: boolean; sizeBytes?: number; lastPlayed?: number /* unix s */; art: GameArt }
export type InputAction = "up"|"down"|"left"|"right"|"accept"|"back"|"home"|"quick"|"tabPrev"|"tabNext"|"action"|"context";
export type SessionState = { kind: "home" } | { kind: "launching"; gameId: string; since: number }
  | { kind: "inGame"; gameId: string } | { kind: "overlay"; gameId: string };
export interface SystemStatus { batteryPercent: number|null; charging: boolean; wifiConnected: boolean;
  wifiSsid: string|null; brightness: number|null /* 0-100 */; volume: number|null /* 0-100 */;
  muted: boolean; bluetoothOn: boolean|null; powerProfile: "power-saver"|"balanced"|"performance"|null }
export interface ReleaseInfo { name: string; version: string }
export interface SteamState { installed: boolean; signedIn: boolean; running: boolean }
export interface AtriumApi {
  library(): Promise<Game[]>; launch(gameId: string): Promise<void>; closeGame(): Promise<void>; resume(): Promise<void>;
  steamState(): Promise<SteamState>; connectSteam(): Promise<void>;
  system(): Promise<SystemStatus>; setBrightness(v: number): Promise<void>; setVolume(v: number): Promise<void>;
  setMuted(m: boolean): Promise<void>; setWifi(on: boolean): Promise<void>; setBluetooth(on: boolean): Promise<void>;
  setPowerProfile(p: NonNullable<SystemStatus["powerProfile"]>): Promise<void>;
  power(action: "sleep"|"restart"|"shutdown"|"desktop"): Promise<void>;
  /** NAME/VERSION from /usr/share/atriumos/release; null when unreadable. */
  release(): Promise<ReleaseInfo|null>;
  onInput(cb: (a: InputAction) => void): () => void; onSession(cb: (s: SessionState) => void): () => void;
}
export const IPC = { library:"library", launch:"launch", closeGame:"closeGame", steamState:"steamState",
  connectSteam:"connectSteam", system:"system", setBrightness:"setBrightness", setVolume:"setVolume",
  setMuted:"setMuted", setWifi:"setWifi", setBluetooth:"setBluetooth", setPowerProfile:"setPowerProfile",
  power:"power", resume:"resume", release:"release", input:"input", session:"session" } as const;
