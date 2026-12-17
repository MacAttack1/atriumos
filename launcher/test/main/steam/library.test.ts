import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, cpSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Game } from "../../../src/shared/types";
import { findSteamRoot, readInstalledGames, mergeOwned } from "../../../src/main/steam/library";

const FIX = join(__dirname, "../../fixtures/steam");
let tmp: string, root: string, sd: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "steam-"));
  root = join(tmp, "root");
  sd = join(tmp, "sd");
  cpSync(join(FIX, "root"), root, { recursive: true });
  cpSync(join(FIX, "sd"), sd, { recursive: true });
  const p = join(root, "steamapps/libraryfolders.vdf");
  writeFileSync(p, readFileSync(p, "utf8").replace("@ROOT@", root).replace("@SD@", sd));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("readInstalledGames", () => {
  it("returns installed games across library folders sorted by lastPlayed then title", async () => {
    const games = await readInstalledGames(root);
    expect(games.map((g) => g.title)).toEqual(["Half-Life 2", "Portal 2", "Portal"]);
    const portal2 = games[1];
    expect(portal2).toMatchObject({
      id: "steam:620", store: "steam", appId: "620", installed: true,
      sizeBytes: 12000000000, lastPlayed: 1700000000,
    });
    expect(games[2].lastPlayed).toBeUndefined();
  });
  it("skips partially installed, Proton/runtime, and corrupt manifests", async () => {
    const ids = (await readInstalledGames(root)).map((g) => g.appId);
    expect(ids).not.toContain("730");
    expect(ids).not.toContain("1493710");
    expect(ids).not.toContain("999");
    expect(ids).not.toContain("555");
  });
  it("skips a corrupt acf containing unusual whitespace and still returns the rest", async () => {
    writeFileSync(join(root, "steamapps/appmanifest_777.acf"),
      '"AppState"\u00a0{\f"appid"\u2028"777"\v"name"\u00a0"Weird"\f"StateFlags"\u00a0"4"');
    const ids = (await readInstalledGames(root)).map((g) => g.appId).sort();
    expect(ids).toEqual(["220", "400", "620"]);
  }, 5000);
  it("ignores a missing library folder", async () => {
    rmSync(sd, { recursive: true });
    const games = await readInstalledGames(root);
    expect(games.map((g) => g.appId).sort()).toEqual(["400", "620"]);
  });
  it("falls back to <root>/steamapps when libraryfolders.vdf is missing or bad", async () => {
    rmSync(join(root, "steamapps/libraryfolders.vdf"));
    expect((await readInstalledGames(root)).map((g) => g.appId).sort()).toEqual(["400", "620"]);
    writeFileSync(join(root, "steamapps/libraryfolders.vdf"), '"x" {');
    expect((await readInstalledGames(root)).length).toBe(2);
  });
  it("returns [] for a nonexistent steam root", async () => {
    expect(await readInstalledGames(join(tmp, "nope"))).toEqual([]);
  });
  it("falls back to CDN art when no cache", async () => {
    const g = (await readInstalledGames(root)).find((x) => x.appId === "620")!;
    expect(g.art.portrait).toBe("https://cdn.cloudflare.steamstatic.com/steam/apps/620/library_600x900_2x.jpg");
    expect(g.art.hero).toBe("https://cdn.cloudflare.steamstatic.com/steam/apps/620/library_hero.jpg");
  });
  it("uses cached art directly and in one-level subfolders", async () => {
    const c = join(root, "appcache/librarycache");
    mkdirSync(join(c, "620"), { recursive: true });
    writeFileSync(join(c, "620/library_600x900.jpg"), "x");
    mkdirSync(join(c, "400/abc123"), { recursive: true });
    writeFileSync(join(c, "400/abc123/library_hero.jpg"), "x");
    const games = await readInstalledGames(root);
    const p2 = games.find((x) => x.appId === "620")!;
    expect(p2.art.portrait).toBe(pathToFileURL(join(c, "620/library_600x900.jpg")).href);
    expect(p2.art.hero).toContain("cdn.cloudflare");
    const p1 = games.find((x) => x.appId === "400")!;
    expect(p1.art.hero).toBe(pathToFileURL(join(c, "400/abc123/library_hero.jpg")).href);
  });
});

describe("findSteamRoot", () => {
  it("returns null when none exist", () => {
    expect(findSteamRoot("/home/u", () => false)).toBeNull();
  });
  it("checks in order", () => {
    const all = new Set(["/home/u/.steam/steam", "/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam"]);
    expect(findSteamRoot("/home/u", (p) => all.has(p))).toBe("/home/u/.steam/steam");
    expect(findSteamRoot("/home/u", () => true)).toBe("/home/u/.local/share/Steam");
    expect(findSteamRoot("/home/u", (p) => p.includes(".var"))).toBe(
      "/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam");
  });
});

describe("mergeOwned", () => {
  const inst = (appId: string, title: string): Game => ({
    id: `steam:${appId}`, store: "steam", appId, title, installed: true,
    art: { portrait: "p", hero: "h" },
  });
  it("puts installed first and adds the rest as not installed", () => {
    const merged = mergeOwned(
      [inst("620", "Portal 2")],
      [{ appId: "70", name: "Half-Life" }, { appId: "10", name: "Counter-Strike" }],
    );
    expect(merged.map((g) => g.title)).toEqual(["Portal 2", "Counter-Strike", "Half-Life"]);
    expect(merged[1]).toEqual({
      id: "steam:10", store: "steam", appId: "10", title: "Counter-Strike", installed: false,
      art: {
        portrait: "https://cdn.cloudflare.steamstatic.com/steam/apps/10/library_600x900_2x.jpg",
        hero: "https://cdn.cloudflare.steamstatic.com/steam/apps/10/library_hero.jpg",
      },
    });
  });
  it("an owned game that is installed appears once, installed", () => {
    const merged = mergeOwned([inst("620", "Portal 2")], [{ appId: "620", name: "Portal 2" }]);
    expect(merged).toHaveLength(1);
    expect(merged[0].installed).toBe(true);
  });
  it("owned tools and runtimes are skipped", () => {
    const merged = mergeOwned([], [{ appId: "228980", name: "Proton 9.0" }, { appId: "5", name: "Steam Linux Runtime 3.0" }]);
    expect(merged).toEqual([]);
  });
});
