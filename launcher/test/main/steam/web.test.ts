import { describe, it, expect } from "vitest";
import { SteamWebLibrary, type OwnedApp, type SteamWebDeps } from "../../../src/main/steam/web";

const USERDATA = "https://store.steampowered.com/dynamicstore/userdata/";
const ITEMS = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=";

interface Harness {
  lib: SteamWebLibrary;
  itemCalls: number[][];
  written: () => string | undefined;
}

function idsOf(url: string): number[] {
  const json = JSON.parse(decodeURIComponent(url.slice(ITEMS.length)));
  return json.ids.map((i: { appid: number }) => i.appid);
}

function make(opts: {
  owned?: number[];
  types?: Record<number, { type: number; name: string }>;
  cache?: OwnedApp[] | string | null;
  signedIn?: boolean;
  fail?: boolean;
  badItems?: boolean;
  /** Ids GetItems does not return at all (unknown to the store). */
  unknown?: number[];
  /** 1-based GetItems call numbers that fail. */
  failCalls?: number[];
}): Harness {
  const itemCalls: number[][] = [];
  let written: string | undefined;
  let stored: string | null =
    typeof opts.cache === "string" ? opts.cache
    : opts.cache ? JSON.stringify({ version: 1, fetchedAt: 1, apps: opts.cache })
    : null;
  const deps: SteamWebDeps = {
    async fetchJson(url) {
      if (opts.fail) throw new Error("offline");
      if (url === USERDATA) return { rgOwnedApps: opts.owned ?? [] };
      if (url.startsWith(ITEMS)) {
        const ids = idsOf(url);
        itemCalls.push(ids);
        if (opts.badItems) return { nope: true };
        if (opts.failCalls?.includes(itemCalls.length)) throw new Error("Steam 502");
        return {
          response: {
            store_items: ids.filter((id) => !opts.unknown?.includes(id)).map((id) => {
              const t = opts.types?.[id] ?? { type: 0, name: `Game ${id}` };
              return { appid: id, type: t.type, name: t.name };
            }),
          },
        };
      }
      throw new Error(`unexpected url ${url}`);
    },
    signedIn: async () => opts.signedIn ?? true,
    readCache: async () => stored,
    writeCache: async (t) => { written = t; stored = t; },
    now: () => 1234,
  };
  return { lib: new SteamWebLibrary(deps), itemCalls, written: () => written };
}

const file = (h: Harness) => JSON.parse(h.written()!);

describe("SteamWebLibrary", () => {
  it("refresh reads owned ids, looks up names, keeps games only, and caches", async () => {
    const h = make({
      owned: [620, 400, 1000],
      types: { 620: { type: 0, name: "Portal 2" }, 400: { type: 0, name: "Portal" }, 1000: { type: 6, name: "Some DLC" } },
    });
    expect(await h.lib.refresh()).toEqual([{ appId: "400", name: "Portal" }, { appId: "620", name: "Portal 2" }]);
    const file = JSON.parse(h.written()!);
    expect(file.apps).toHaveLength(2);
    expect(file.version).toBe(1);
    expect(file.fetchedAt).toBe(1234);
  });

  it("drops games with an empty name", async () => {
    const h = make({ owned: [1, 2], types: { 1: { type: 0, name: "" }, 2: { type: 0, name: "Two" } } });
    expect(await h.lib.refresh()).toEqual([{ appId: "2", name: "Two" }]);
  });

  it("looks names up in batches of 100", async () => {
    const owned = Array.from({ length: 250 }, (_, i) => i + 1);
    const h = make({ owned });
    const apps = await h.lib.refresh();
    expect(h.itemCalls.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(apps).toHaveLength(250);
  });

  it("does not look up names already cached", async () => {
    const h = make({ owned: [620, 400], cache: [{ appId: "620", name: "Portal 2" }] });
    const apps = await h.lib.refresh();
    expect(h.itemCalls).toEqual([[400]]);
    expect(apps).toEqual([{ appId: "400", name: "Game 400" }, { appId: "620", name: "Portal 2" }]);
  });

  it("expired session keeps the cache and reports disconnected", async () => {
    const cached = [{ appId: "620", name: "Portal 2" }];
    const h = make({ owned: [], cache: cached, signedIn: false });
    expect(await h.lib.connected()).toBe(false);
    expect(await h.lib.refresh()).toEqual(cached);
    expect(h.written()).toBeUndefined();
  });

  it("offline uses the cache", async () => {
    const cached = [{ appId: "620", name: "Portal 2" }];
    const h = make({ cache: cached, fail: true });
    expect(await h.lib.refresh()).toEqual(cached);
    expect(h.written()).toBeUndefined();
  });

  it("a malformed name batch keeps the cached games and looks those ids up again next time", async () => {
    const cached = [{ appId: "620", name: "Portal 2" }];
    const h = make({ owned: [620, 400], cache: cached, badItems: true });
    expect(await h.lib.refresh()).toEqual(cached);
    expect(file(h).apps).toEqual(cached);
    expect(file(h).skipped).toEqual([]);
  });

  it("a signed-in session whose owned list comes back empty is expired: the cache is kept", async () => {
    const cached = [{ appId: "620", name: "Portal 2" }];
    const h = make({ owned: [], cache: cached, signedIn: true });
    expect(await h.lib.refresh()).toEqual(cached);
    expect(await h.lib.owned()).toEqual(cached);
    expect(await h.lib.expired()).toBe(true);
    expect(await h.lib.lastSync()).toBe(1); // the last successful fetch, not now
  });

  it("a successful refresh after an expired one clears the expired mark", async () => {
    const cached = [{ appId: "620", name: "Portal 2" }];
    const h = make({ owned: [], cache: cached, signedIn: true });
    await h.lib.refresh();
    expect(await h.lib.expired()).toBe(true);
    const h2 = make({ owned: [620], cache: h.written()!, signedIn: true });
    await h2.lib.refresh();
    expect(await h2.lib.expired()).toBe(false);
    expect(await h2.lib.lastSync()).toBe(1234);
  });

  it("an empty owned list with an empty cache is not expired (nothing owned yet)", async () => {
    const h = make({ owned: [], signedIn: true });
    expect(await h.lib.refresh()).toEqual([]);
    expect(await h.lib.expired()).toBe(false);
  });

  it("non-games and unknown ids are skipped and never looked up again", async () => {
    const h = make({ owned: [1, 2, 3], types: { 2: { type: 6, name: "Soundtrack" } }, unknown: [3] });
    expect(await h.lib.refresh()).toEqual([{ appId: "1", name: "Game 1" }]);
    expect(file(h).skipped.sort()).toEqual(["2", "3"]);
    h.itemCalls.length = 0;
    expect(await h.lib.refresh()).toEqual([{ appId: "1", name: "Game 1" }]);
    expect(h.itemCalls).toEqual([]);
  });

  it("a failed later batch keeps the batches that worked and retries only its ids", async () => {
    const owned = Array.from({ length: 250 }, (_, i) => i + 1);
    const h = make({ owned, failCalls: [2] });
    const apps = await h.lib.refresh();
    expect(apps).toHaveLength(150);
    expect(file(h).apps).toHaveLength(150);
    expect(file(h).skipped).toEqual([]);
    h.itemCalls.length = 0;
    const again = make({ owned, cache: h.written()! });
    expect(await again.lib.refresh()).toHaveLength(250);
    expect(again.itemCalls).toEqual([Array.from({ length: 100 }, (_, i) => i + 101)]);
  });

  it("owned returns the cache, and an empty list when missing or unparsable", async () => {
    expect(await make({ cache: [{ appId: "1", name: "One" }] }).lib.owned()).toEqual([{ appId: "1", name: "One" }]);
    expect(await make({}).lib.owned()).toEqual([]);
    expect(await make({ cache: "{not json" }).lib.owned()).toEqual([]);
  });

  it("clear empties the cache", async () => {
    const h = make({ cache: [{ appId: "620", name: "Portal 2" }] });
    await h.lib.clear();
    expect(JSON.parse(h.written()!).apps).toEqual([]);
    expect(await h.lib.owned()).toEqual([]);
  });
});
