import { promises as fsp } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Game, GameArt } from "../../shared/types";
import { parseVdf, vdfGet, type VdfObject } from "./vdf";
import type { OwnedApp } from "./web";

export interface FsApi {
  readFile(path: string): Promise<string>;
  readdir(path: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
}

export const defaultFs: FsApi = {
  readFile: (p) => fsp.readFile(p, "utf8"),
  readdir: (p) => fsp.readdir(p),
  exists: (p) => fsp.access(p).then(() => true, () => false),
};

export const SKIP_APPIDS = new Set(["228980", "1070560", "1391110", "1628350", "1493710", "2180100", "2805730", "3658110"]);
export const SKIP_NAME = /^(Proton|Steam Linux Runtime|Steamworks Common)/;
const CDN = "https://cdn.cloudflare.steamstatic.com/steam/apps";

export function findSteamRoot(home: string, exists: (p: string) => boolean): string | null {
  const candidates = [
    join(home, ".local/share/Steam"),
    join(home, ".steam/steam"),
    join(home, ".var/app/com.valvesoftware.Steam/.local/share/Steam"),
  ];
  return candidates.find((p) => exists(p)) ?? null;
}

export async function libraryFolders(root: string, fs: FsApi): Promise<string[]> {
  const fallback = [root];
  try {
    const vdf = parseVdf(await fs.readFile(join(root, "steamapps/libraryfolders.vdf")));
    const lf = vdfGet(vdf, "libraryfolders");
    if (!lf || typeof lf === "string") return fallback;
    const paths: string[] = [];
    for (const entry of Object.values(lf)) {
      if (typeof entry === "string") continue;
      const p = vdfGet(entry, "path");
      if (typeof p === "string" && p && !paths.includes(p)) paths.push(p);
    }
    return paths.length ? paths : fallback;
  } catch {
    return fallback;
  }
}

async function findArt(root: string, appId: string, file: string, fs: FsApi): Promise<string | null> {
  const dir = join(root, "appcache/librarycache", appId);
  const direct = join(dir, file);
  if (await fs.exists(direct)) return pathToFileURL(direct).href;
  let subs: string[];
  try { subs = await fs.readdir(dir); } catch { return null; }
  for (const s of subs.slice().sort()) {
    const p = join(dir, s, file);
    if (await fs.exists(p)) return pathToFileURL(p).href;
  }
  return null;
}

async function artFor(root: string, appId: string, fs: FsApi): Promise<GameArt> {
  const portrait = (await findArt(root, appId, "library_600x900.jpg", fs)) ?? `${CDN}/${appId}/library_600x900_2x.jpg`;
  const hero = (await findArt(root, appId, "library_hero.jpg", fs)) ?? `${CDN}/${appId}/library_hero.jpg`;
  const art: GameArt = { portrait, hero };
  const logo = await findArt(root, appId, "logo.png", fs);
  if (logo) art.logo = logo;
  return art;
}

function num(v: unknown): number | undefined {
  if (typeof v !== "string") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function readInstalledGames(steamRoot: string, fsApi: FsApi = defaultFs): Promise<Game[]> {
  const games = new Map<string, Game>();
  for (const folder of await libraryFolders(steamRoot, fsApi)) {
    const apps = join(folder, "steamapps");
    let files: string[];
    try { files = await fsApi.readdir(apps); } catch { continue; }
    for (const f of files.filter((n) => /^appmanifest_.*\.acf$/.test(n)).sort()) {
      let state: VdfObject | undefined;
      try {
        const parsed = vdfGet(parseVdf(await fsApi.readFile(join(apps, f))), "AppState");
        if (parsed && typeof parsed !== "string") state = parsed;
      } catch { continue; }
      if (!state) continue;
      const appId = vdfGet(state, "appid");
      const name = vdfGet(state, "name");
      const flags = num(vdfGet(state, "StateFlags"));
      if (typeof appId !== "string" || !/^\d+$/.test(appId) || typeof name !== "string" || !name) continue;
      if (flags === undefined || (flags & 4) === 0) continue;
      if (SKIP_APPIDS.has(appId) || SKIP_NAME.test(name)) continue;
      if (games.has(appId)) continue;
      const lp = num(vdfGet(state, "LastPlayed"));
      const size = num(vdfGet(state, "SizeOnDisk"));
      const game: Game = {
        id: `steam:${appId}`, store: "steam", appId, title: name, installed: true,
        art: await artFor(steamRoot, appId, fsApi),
      };
      if (size !== undefined) game.sizeBytes = size;
      if (lp) game.lastPlayed = lp;
      games.set(appId, game);
    }
  }
  return [...games.values()].sort((a, b) => {
    const la = a.lastPlayed ?? -1, lb = b.lastPlayed ?? -1;
    return lb - la || a.title.localeCompare(b.title);
  });
}

export function mergeOwned(installed: Game[], owned: OwnedApp[]): Game[] {
  const seen = new Set(installed.map((g) => g.appId));
  const extra: Game[] = [];
  for (const { appId, name } of owned) {
    if (seen.has(appId) || SKIP_APPIDS.has(appId) || SKIP_NAME.test(name)) continue;
    seen.add(appId);
    extra.push({
      id: `steam:${appId}`, store: "steam", appId, title: name, installed: false,
      art: { portrait: `${CDN}/${appId}/library_600x900_2x.jpg`, hero: `${CDN}/${appId}/library_hero.jpg` },
    });
  }
  extra.sort((a, b) => a.title.localeCompare(b.title));
  return [...installed, ...extra];
}
