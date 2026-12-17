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

function parseCache(text: string | null): OwnedApp[] {
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !Array.isArray(parsed.apps)) return [];
    const apps: OwnedApp[] = [];
    for (const a of parsed.apps) {
      if (isRecord(a) && typeof a.appId === "string" && typeof a.name === "string" && a.name) {
        apps.push({ appId: a.appId, name: a.name });
      }
    }
    return apps.sort(byName);
  } catch {
    return [];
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

/** Throws on a malformed response so the whole refresh counts as failed. */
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

  connected(): Promise<boolean> {
    return this.d.signedIn().catch(() => false);
  }

  async owned(): Promise<OwnedApp[]> {
    try {
      return parseCache(await this.d.readCache());
    } catch {
      return [];
    }
  }

  async refresh(): Promise<OwnedApp[]> {
    const cached = await this.owned();
    try {
      if (!(await this.d.signedIn())) return cached;
      const data = await this.d.fetchJson(OWNED_URL);
      const ids = isRecord(data) ? data.rgOwnedApps : undefined;
      if (!Array.isArray(ids) || !ids.every((n) => Number.isInteger(n))) return cached;
      const ownedIds = [...new Set(ids as number[])];
      const known = new Map(cached.map((a) => [a.appId, a]));
      const result = new Map<string, OwnedApp>();
      const missing: number[] = [];
      for (const id of ownedIds) {
        const hit = known.get(String(id));
        if (hit) result.set(hit.appId, hit);
        else missing.push(id);
      }
      for (let i = 0; i < missing.length; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        for (const app of parseItems(await this.d.fetchJson(itemsUrl(batch)))) {
          if (batch.includes(Number(app.appId))) result.set(app.appId, app);
        }
      }
      const apps = [...result.values()].sort(byName);
      await this.write(apps);
      return apps;
    } catch {
      return cached;
    }
  }

  async clear(): Promise<void> {
    await this.write([]);
  }

  private write(apps: OwnedApp[]): Promise<void> {
    return this.d.writeCache(JSON.stringify({ version: 1, fetchedAt: this.d.now(), apps }));
  }
}
