import { describe, it, expect, vi } from "vitest";

vi.mock("electron", () => ({ BrowserWindow: class {}, session: {} }));
const { isSteamUrl } = await import("../../../src/main/steam/webWindow");

describe("isSteamUrl", () => {
  it("allows only Steam's https hosts", () => {
    expect(isSteamUrl("https://store.steampowered.com/login/")).toBe(true);
    expect(isSteamUrl("https://login.steampowered.com/jwt/finalizelogin")).toBe(true);
    expect(isSteamUrl("https://steamcommunity.com/login/home/")).toBe(true);
    expect(isSteamUrl("http://store.steampowered.com/")).toBe(false);
    expect(isSteamUrl("https://steampowered.com.evil.example/")).toBe(false);
    expect(isSteamUrl("https://evilsteampowered.com/")).toBe(false);
    expect(isSteamUrl("not a url")).toBe(false);
  });
});
