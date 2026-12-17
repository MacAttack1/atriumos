import { describe, it, expect } from "vitest";
import type { FsApi } from "../../../src/main/steam/library";
import { SteamDownloads } from "../../../src/main/downloads/steam";

const ROOT = "/steam";
function manifest(appid: string, name: string, flags: number, done = 0, total = 0): string {
  return `"AppState"\n{\n"appid" "${appid}"\n"name" "${name}"\n"StateFlags" "${flags}"\n"BytesDownloaded" "${done}"\n"BytesToDownload" "${total}"\n}\n`;
}
function memFs(files: Record<string, string>): FsApi {
  return {
    readFile: async (p) => { if (p in files) return files[p]; throw new Error("ENOENT"); },
    readdir: async (p) => {
      const pre = p.endsWith("/") ? p : p + "/";
      const names = Object.keys(files).filter((f) => f.startsWith(pre) && !f.slice(pre.length).includes("/")).map((f) => f.slice(pre.length));
      if (!names.length) throw new Error("ENOENT");
      return names;
    },
    exists: async (p) => p in files,
  };
}
const mf = (id: string) => `${ROOT}/steamapps/appmanifest_${id}.acf`;

describe("SteamDownloads", () => {
  it("flags 1026 with bytes reads as downloading with progress", async () => {
    const d = new SteamDownloads(() => ROOT, memFs({ [mf("620")]: manifest("620", "Portal 2", 1026, 500, 2000) }), () => 0);
    expect(await d.poll()).toEqual([{ gameId: "steam:620", store: "steam", title: "Portal 2", state: "downloading", bytesDone: 500, bytesTotal: 2000, bytesPerSec: null }]);
  });
  it("flags 514 is paused", async () => {
    const d = new SteamDownloads(() => ROOT, memFs({ [mf("620")]: manifest("620", "Portal 2", 514, 1, 0) }), () => 0);
    const [i] = await d.poll();
    expect(i.state).toBe("paused");
    expect(i.bytesTotal).toBeNull();
  });
  it("flags 6 is queued", async () => {
    const d = new SteamDownloads(() => ROOT, memFs({ [mf("620")]: manifest("620", "Portal 2", 6) }), () => 0);
    expect((await d.poll())[0].state).toBe("queued");
  });
  it("speed comes from the change between polls", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 1000, 9000) };
    let t = 0;
    const d = new SteamDownloads(() => ROOT, memFs(files), () => t);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 1026, 3000, 9000);
    t = 2000;
    expect((await d.poll())[0].bytesPerSec).toBe(1000);
  });
  it("a finished download becomes done and stays listed", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 900, 1000) };
    const d = new SteamDownloads(() => ROOT, memFs(files), () => 0);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 4);
    expect((await d.poll())[0]).toMatchObject({ state: "done", gameId: "steam:620" });
    expect((await d.poll())[0].state).toBe("done");
  });
  it("fully installed games that never downloaded are not listed", async () => {
    const d = new SteamDownloads(() => ROOT, memFs({ [mf("620")]: manifest("620", "Portal 2", 4) }), () => 0);
    expect(await d.poll()).toEqual([]);
  });
  it("returns nothing without a Steam root and skips runtimes", async () => {
    expect(await new SteamDownloads(() => null, memFs({}), () => 0).poll()).toEqual([]);
    const d = new SteamDownloads(() => ROOT, memFs({ [mf("1493710")]: manifest("1493710", "Proton Experimental", 6), [mf("5")]: manifest("5", "Steam Linux Runtime 3", 6) }), () => 0);
    expect(await d.poll()).toEqual([]);
  });
  it("a done item reports its full size and has no speed", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 900, 1000) };
    const d = new SteamDownloads(() => ROOT, memFs(files), () => 0);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 4);
    expect((await d.poll())[0]).toMatchObject({ state: "done", bytesDone: 1000, bytesTotal: 1000, bytesPerSec: null });
  });
  it("a finished game that downloads again appears once", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 900, 1000) };
    const d = new SteamDownloads(() => ROOT, memFs(files), () => 0);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 4);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 1030, 10, 500);
    const items = await d.poll();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ state: "downloading", bytesTotal: 500 });
  });
});
