import { describe, it, expect } from "vitest";
import { drives } from "../../../src/main/downloads/drives";

/** Every path on its own device unless told otherwise. */
const devs = (map: Record<string, number> = {}) => async (p: string) => ({ dev: map[p] ?? p.length * 1000 + p.charCodeAt(p.length - 1) });

describe("drives", () => {
  it("labels internal storage and SD cards", async () => {
    const stats: Record<string, { bavail: bigint; bsize: bigint; blocks: bigint }> = {
      "/home/deck/.local/share/Steam": { bavail: 10n, bsize: 4096n, blocks: 100n },
      "/run/media/deck/MySD": { bavail: 20n, bsize: 4096n, blocks: 200n },
    };
    const out = await drives(Object.keys(stats), async (p) => stats[p], devs());
    expect(out).toEqual([
      { path: "/home/deck/.local/share/Steam", label: "Internal storage", freeBytes: 40960, totalBytes: 409600 },
      { path: "/run/media/deck/MySD", label: "SD card or drive (MySD)", freeBytes: 81920, totalBytes: 819200 },
    ]);
  });
  it("an SD card's label is its mount name, not the library folder inside it", async () => {
    const out = await drives(["/run/media/deck/MySD/SteamLibrary"], async () => ({ bavail: 1, bsize: 1, blocks: 1 }), devs());
    expect(out[0].label).toBe("SD card or drive (MySD)");
  });
  it("two folders on one filesystem give one drive", async () => {
    const out = await drives(["/a", "/a/b"], async () => ({ bavail: 1, bsize: 10, blocks: 5 }), devs({ "/a": 7, "/a/b": 7 }));
    expect(out).toHaveLength(1);
    expect(out[0].path).toBe("/a");
  });
  it("one filesystem stays one drive while a download changes its free space between reads", async () => {
    let free = 100;
    const out = await drives(["/a", "/a/b"], async () => ({ bavail: free--, bsize: 10, blocks: 500 }), devs({ "/a": 7, "/a/b": 7 }));
    expect(out).toHaveLength(1);
  });
  it("two filesystems of the same size are two drives", async () => {
    const out = await drives(["/a", "/run/media/deck/Card"], async () => ({ bavail: 1, bsize: 10, blocks: 5 }), devs({ "/a": 1, "/run/media/deck/Card": 2 }));
    expect(out).toHaveLength(2);
  });
  it("skips a folder whose statfs fails", async () => {
    const out = await drives(["/x", "/y"], async (p) => { if (p === "/x") throw new Error("no"); return { bavail: 1, bsize: 1, blocks: 1 }; }, devs());
    expect(out.map((d) => d.path)).toEqual(["/y"]);
  });
});
