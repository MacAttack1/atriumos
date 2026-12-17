import { describe, it, expect } from "vitest";
import { drives } from "../../../src/main/downloads/drives";

describe("drives", () => {
  it("labels internal storage and SD cards", async () => {
    const stats: Record<string, { bavail: bigint; bsize: bigint; blocks: bigint }> = {
      "/home/deck/.local/share/Steam": { bavail: 10n, bsize: 4096n, blocks: 100n },
      "/run/media/deck/MySD": { bavail: 20n, bsize: 4096n, blocks: 200n },
    };
    const out = await drives(Object.keys(stats), async (p) => stats[p]);
    expect(out).toEqual([
      { path: "/home/deck/.local/share/Steam", label: "Internal storage", freeBytes: 40960, totalBytes: 409600 },
      { path: "/run/media/deck/MySD", label: "SD card or drive (MySD)", freeBytes: 81920, totalBytes: 819200 },
    ]);
  });
  it("two folders on one filesystem give one drive", async () => {
    const out = await drives(["/a", "/a/b"], async () => ({ bavail: 1, bsize: 10, blocks: 5 }));
    expect(out).toHaveLength(1);
    expect(out[0].path).toBe("/a");
  });
  it("skips a folder whose statfs fails", async () => {
    const out = await drives(["/x", "/y"], async (p) => { if (p === "/x") throw new Error("no"); return { bavail: 1, bsize: 1, blocks: 1 }; });
    expect(out.map((d) => d.path)).toEqual(["/y"]);
  });
});
