import { describe, it, expect, vi } from "vitest";
import { byTitle, formatBytes, formatSize, syncedText } from "../../src/renderer/format";
import type { Game } from "../../src/shared/types";

const g = (title: string): Game => ({ id: "steam:" + title, store: "steam", appId: "1", title, installed: true, art: { portrait: "", hero: "" } });

describe("syncedText (finding 7: lastSync is in ms, like Date.now())", () => {
  const now = 1_765_000_000_000;
  it("counts minutes, hours and days from a ms time", () => {
    expect(syncedText(now - 20_000, now)).toBe("Synced just now");
    expect(syncedText(now - 5 * 60_000, now)).toBe("Synced 5 minutes ago");
    expect(syncedText(now - 2 * 3_600_000, now)).toBe("Synced 2 hours ago");
    expect(syncedText(now - 86_400_000, now)).toBe("Synced 1 day ago");
    expect(syncedText(null, now)).toBeNull();
  });
});

describe("byTitle (finding 8)", () => {
  it("sorts case-insensitively and numbers by value", () => {
    const titles = ["item 10", "Item 2", "apple", "Banana", "item 1"].map(g).sort(byTitle).map((x) => x.title);
    expect(titles).toEqual(["apple", "Banana", "item 1", "Item 2", "item 10"]);
  });
  it("uses one shared collator instead of a localeCompare call per comparison", () => {
    const spy = vi.spyOn(String.prototype, "localeCompare");
    Array.from({ length: 200 }, (_, i) => g(`Game ${200 - i}`)).sort(byTitle);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("formatSize (binary units, like Downloads)", () => {
  it("agrees with formatBytes for the same game", () => {
    expect(formatSize(40 * 1024 ** 3)).toBe("40.0 GB");
    expect(formatSize(40 * 1024 ** 3)).toBe(formatBytes(40 * 1024 ** 3));
    expect(formatSize(12_400_000_000)).toBe("11.5 GB");
    expect(formatSize(300 * 1024 ** 2)).toBe("300 MB");
    expect(formatSize(0)).toBeNull();
  });
});
