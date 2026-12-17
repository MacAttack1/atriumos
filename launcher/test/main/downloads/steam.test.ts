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
/** A clock that moves 1 s per reading, so every poll is a fresh read (reads within 900 ms are shared). */
const clock = () => { let t = 0; return () => (t += 1000); };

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
    const d = new SteamDownloads(() => ROOT, memFs(files), clock());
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
    const d = new SteamDownloads(() => ROOT, memFs(files), clock());
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 4);
    expect((await d.poll())[0]).toMatchObject({ state: "done", bytesDone: 1000, bytesTotal: 1000, bytesPerSec: null });
  });
  it("a finished game that downloads again appears once", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 900, 1000) };
    const d = new SteamDownloads(() => ROOT, memFs(files), clock());
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 4);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 1030, 10, 500);
    const items = await d.poll();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ state: "downloading", bytesTotal: 500 });
  });

  it("callers within 900 ms share one read of the manifests (finding 10)", async () => {
    const fs = memFs({ [mf("620")]: manifest("620", "Portal 2", 1026, 1000, 9000) });
    let reads = 0;
    const readFile = fs.readFile;
    fs.readFile = async (p) => { reads++; return readFile(p); };
    let t = 0;
    const d = new SteamDownloads(() => ROOT, fs, () => t);
    const [a, b] = await Promise.all([d.poll(), d.poll()]);
    expect(a).toEqual(b);
    const once = reads;
    expect(once).toBeGreaterThan(0);
    t = 500;
    await d.poll();
    expect(reads).toBe(once);
    t = 1000;
    await d.poll();
    expect(reads).toBe(2 * once);
  });

  it("speed holds between Steam's manifest updates and goes away after 10 s without change (finding 10)", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 1000, 90000) };
    let t = 0;
    const d = new SteamDownloads(() => ROOT, memFs(files), () => t);
    await d.poll();
    t = 1000; await d.poll(); // unchanged
    files[mf("620")] = manifest("620", "Portal 2", 1026, 3000, 90000);
    t = 2000;
    expect((await d.poll())[0].bytesPerSec).toBe(1000);
    t = 3000;
    expect((await d.poll())[0].bytesPerSec).toBe(1000); // not 0 while Steam has not written new bytes yet
    t = 12_500;
    expect((await d.poll())[0].bytesPerSec).toBeNull();
  });

  it("speed is the average over a sliding window of about 8 s (finding 10)", async () => {
    const files: Record<string, string> = {};
    let t = 0;
    const d = new SteamDownloads(() => ROOT, memFs(files), () => t);
    const at = async (ms: number, bytes: number) => {
      files[mf("620")] = manifest("620", "Portal 2", 1026, bytes, 90000);
      t = ms;
      return (await d.poll())[0].bytesPerSec;
    };
    await at(0, 0);
    await at(2000, 2000);
    await at(4000, 6000);
    expect(await at(6000, 8000)).toBe(Math.round(8000 * 1000 / 6000));
    expect(await at(12_000, 14_000)).toBe(1000); // from the 4 s sample on: (14000 - 6000) / 8 s
  });

  it("paused and queued items have no speed", async () => {
    const files: Record<string, string> = { [mf("620")]: manifest("620", "Portal 2", 1026, 1000, 9000) };
    let t = 0;
    const d = new SteamDownloads(() => ROOT, memFs(files), () => t);
    await d.poll();
    files[mf("620")] = manifest("620", "Portal 2", 514, 3000, 9000);
    t = 2000;
    expect((await d.poll())[0]).toMatchObject({ state: "paused", bytesPerSec: null });
  });
});
