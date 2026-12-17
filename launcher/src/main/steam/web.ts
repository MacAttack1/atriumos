export interface OwnedApp { appId: string; name: string }

export interface SteamWebDeps {
  fetchJson(url: string): Promise<unknown>;
  signedIn(): Promise<boolean>;
  readCache(): Promise<string | null>;
  writeCache(text: string): Promise<void>;
  now(): number;
}

const OWNED_URL = "https://store.steampowered.com/dynamicstore/userdata/";
const ITEMS_URL = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=";
const BATCH = 100;
const TYPE_GAME = 0;

function byName(a: OwnedApp, b: OwnedApp): number {
  return a.name.localeCompare(b.name) || a.appId.localeCompare(b.appId);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** The owned-games cache (steam-owned.json, version 1). */
interface CacheState {
  apps: OwnedApp[];
  /** Owned ids that are not games (DLC, soundtracks, tools) or unknown to the store: never looked up again. */
  skipped: string[];
  /** When the owned list was last fetched successfully (ms). */
  fetchedAt: number | null;
  /** The last refresh found a dead web session (signed in, but Steam answered with an empty owned list). */
  expired: boolean;
}

const EMPTY: CacheState = { apps: [], skipped: [], fetchedAt: null, expired: false };

function parseCache(text: string | null): CacheState {
  if (!text) return EMPTY;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !Array.isArray(parsed.apps)) return EMPTY;
    const apps: OwnedApp[] = [];
    for (const a of parsed.apps) {
      if (isRecord(a) && typeof a.appId === "string" && typeof a.name === "string" && a.name) {
        apps.push({ appId: a.appId, name: a.name });
      }
    }
    const skipped = Array.isArray(parsed.skipped) ? parsed.skipped.filter((x): x is string => typeof x === "string") : [];
    const fetchedAt = typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : null;
    return { apps: apps.sort(byName), skipped, fetchedAt, expired: parsed.expired === true };
  } catch {
    return EMPTY;
  }
}

function itemsUrl(ids: number[]): string {
  const input = {
    ids: ids.map((appid) => ({ appid })),
    context: { language: "english", country_code: "US" },
    data_request: { include_basic_info: true },
  };
  return ITEMS_URL + encodeURIComponent(JSON.stringify(input));
}

/** Throws on a malformed response so the batch counts as failed. */
function parseItems(json: unknown): OwnedApp[] {
  const items = isRecord(json) && isRecord(json.response) ? json.response.store_items : undefined;
  if (!Array.isArray(items)) throw new Error("malformed GetItems response");
  const apps: OwnedApp[] = [];
  for (const it of items) {
    if (!isRecord(it)) continue;
    const { appid, type, name } = it;
    if (type !== TYPE_GAME || typeof name !== "string" || !name) continue;
    if (typeof appid !== "number" || !Number.isInteger(appid)) continue;
    apps.push({ appId: String(appid), name });
  }
  return apps;
}

export class SteamWebLibrary {
  constructor(private readonly d: SteamWebDeps) {}

  /** A Steam login cookie exists (it may still be dead: see expired()). */
  connected(): Promise<boolean> {
    return this.d.signedIn().catch(() => false);
  }

  async owned(): Promise<OwnedApp[]> {
    return (await this.read()).apps;
  }

  /** The last refresh found the web session dead; the cached list is kept until a refresh works again. */
  async expired(): Promise<boolean> {
    return (await this.read()).expired;
  }

  /** When the owned list was last fetched successfully; null when nothing is cached (never synced, or disconnected). */
  async lastSync(): Promise<number | null> {
    const c = await this.read();
    return c.apps.length > 0 ? c.fetchedAt : null;
  }

  /**
   * Fetches the owned ids and looks up the names of new ones, 100 per request. Never throws: on
   * any failure the cached list is returned. A name batch that fails is skipped (its ids are looked
   * up next time) and the batches that worked are kept.
   */
  async refresh(): Promise<OwnedApp[]> {
    const cache = await this.read();
    const cached = cache.apps;
    try {
      if (!(await this.d.signedIn())) return cached;
      const data = await this.d.fetchJson(OWNED_URL);
      const ids = isRecord(data) ? data.rgOwnedApps : undefined;
      if (!Array.isArray(ids) || !ids.every((n) => Number.isInteger(n))) return cached;
      const ownedIds = [...new Set(ids as number[])];
      if (ownedIds.length === 0 && cached.length > 0) {
        // Steam answers a request with a dead session as if nothing were owned: keep the list.
        if (!cache.expired) await this.write({ ...cache, expired: true });
        return cached;
      }
      const known = new Map(cached.map((a) => [a.appId, a]));
      const wasSkipped = new Set(cache.skipped);
      const result = new Map<string, OwnedApp>();
      const skipped = new Set<string>();
      const missing: number[] = [];
      for (const id of ownedIds) {
        const key = String(id);
        const hit = known.get(key);
        if (hit) result.set(key, hit);
        else if (wasSkipped.has(key)) skipped.add(key);
        else missing.push(id);
      }
      for (let i = 0; i < missing.length; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        let found: OwnedApp[];
        try {
          found = parseItems(await this.d.fetchJson(itemsUrl(batch)));
        } catch {
          continue; // looked up again next time
        }
        const games = new Map(found.map((a) => [a.appId, a]));
        for (const id of batch) {
          const app = games.get(String(id));
          if (app) result.set(app.appId, app);
          else skipped.add(String(id));
        }
      }
      const apps = [...result.values()].sort(byName);
      await this.write({ apps, skipped: [...skipped], fetchedAt: this.d.now(), expired: false });
      return apps;
    } catch {
      return cached;
    }
  }

  async clear(): Promise<void> {
    await this.write({ ...EMPTY, fetchedAt: this.d.now() });
  }

  private async read(): Promise<CacheState> {
    try {
      return parseCache(await this.d.readCache());
    } catch {
      return EMPTY;
    }
  }

  private write(c: CacheState): Promise<void> {
    const file = { version: 1, fetchedAt: c.fetchedAt, apps: c.apps, skipped: c.skipped, ...(c.expired ? { expired: true } : {}) };
    return this.d.writeCache(JSON.stringify(file));
  }
}
