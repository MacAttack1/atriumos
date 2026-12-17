import { describe, it, expect } from "vitest";
import { manifestText, SteamInstaller } from "../../../src/main/steam/install";
import type { SteamClient } from "../../../src/main/steam/client";

describe("manifestText", () => {
  it("matches the exact layout", () => {
    expect(manifestText("620", "Portal 2")).toBe(
      [
        '"AppState"',
        "{",
        '\t"appid"\t\t"620"',
        '\t"Universe"\t\t"1"',
        '\t"name"\t\t"Portal 2"',
        '\t"StateFlags"\t\t"1026"',
        '\t"installdir"\t\t"Portal 2"',
        '\t"LastUpdated"\t\t"0"',
        '\t"SizeOnDisk"\t\t"0"',
        '\t"BytesToDownload"\t\t"0"',
        '\t"BytesDownloaded"\t\t"0"',
        '\t"AutoUpdateBehavior"\t\t"0"',
        '\t"AllowOtherDownloadsWhileRunning"\t\t"0"',
        "}",
        "",
      ].join("\n"),
    );
  });

  it("installdir strips quotes, backslashes and slashes", () => {
    const t = manifestText("5", 'A"B\\C/D: E');
    expect(t).toContain('"installdir"\t\t"ABCD E"');
    expect(t).not.toMatch(/\\/);
    expect(manifestText("7", '"""')).toContain('"installdir"\t\t"app7"');
    expect(manifestText("7", '  / ')).toContain('"installdir"\t\t"app7"');
  });

  it("strips control characters and slashes from the name, and needs a letter or digit for installdir", () => {
    expect(manifestText("5", "A\nB/C\u0001")).toContain('"name"\t\t"ABC"');
    expect(manifestText("5", "..")).toContain('"installdir"\t\t"app5"');
    expect(manifestText("5", ". -_")).toContain('"installdir"\t\t"app5"');
  });

  it("never lets quotes or backslashes into the name field", () => {
    const t = manifestText("5", 'A"B\\C');
    expect(t).toContain('"name"\t\t"ABC"');
  });
});

function setup(opts: { startedAfter?: number; existing?: string[]; failSleepOnce?: boolean } = {}) {
  let failSleep = opts.failSleepOnce ?? false;
  const files = new Map<string, { text: string; mode: number }>();
  for (const f of opts.existing ?? []) files.set(f, { text: "", mode: 0o644 });
  const events: string[] = [];
  const sleeps: number[] = [];
  let polls = 0;
  const client = {
    restartHidden: async () => { events.push("restart"); },
  } as unknown as SteamClient;
  const installer = new SteamInstaller({
    client,
    writeFile: async (p, text, mode) => { files.set(p, { text, mode }); events.push("write " + p); },
    exists: async (p) => files.has(p),
    progress: async () => {
      polls++;
      return { started: opts.startedAfter !== undefined && polls > opts.startedAfter };
    },
    sleep: async (ms) => {
      if (failSleep) { failSleep = false; throw new Error("sleep failed"); }
      sleeps.push(ms);
    },
    showDialog: async (id) => { events.push("dialog " + id); },
  });
  return { installer, files, events, sleeps, polls: () => polls };
}

const LIB = "/lib";
const acf = (id: string) => `/lib/steamapps/appmanifest_${id}.acf`;

describe("SteamInstaller", () => {
  it("writes the manifest and restarts Steam once", async () => {
    const s = setup({ startedAfter: 0 });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("queued");
    expect(s.files.get(acf("620"))).toEqual({ text: manifestText("620", "Portal 2"), mode: 0o644 });
    expect(s.events.filter((e) => e === "restart")).toHaveLength(1);
    expect(s.events.indexOf("write " + acf("620"))).toBeLessThan(s.events.indexOf("restart"));
    expect(s.events.some((e) => e.startsWith("dialog"))).toBe(false);
  });

  it("second install of the same game is a no-op", async () => {
    const s = setup({ startedAfter: 0 });
    await s.installer.install("620", "Portal 2", LIB);
    s.events.length = 0;
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("alreadyQueued");
    expect(s.events).toEqual([]);
  });

  it("an existing manifest is alreadyQueued without writes or restart", async () => {
    const s = setup({ existing: [acf("1")] });
    expect(await s.installer.install("1", "X", LIB)).toBe("alreadyQueued");
    expect(s.events).toEqual([]);
  });

  it("concurrent installs of the same game write once", async () => {
    const s = setup({ startedAfter: 0 });
    const r = await Promise.all([s.installer.install("9", "N", LIB), s.installer.install("9", "N", LIB)]);
    expect(r.sort()).toEqual(["alreadyQueued", "queued"]);
    expect(s.events.filter((e) => e.startsWith("write"))).toHaveLength(1);
  });

  it("installs within 5 s share one restart", async () => {
    const s = setup({ startedAfter: 0 });
    const r = await Promise.all([
      s.installer.install("1", "A", LIB),
      s.installer.install("2", "B", LIB),
      s.installer.install("3", "C", LIB),
    ]);
    expect(r).toEqual(["queued", "queued", "queued"]);
    expect(s.events.filter((e) => e === "restart")).toHaveLength(1);
    expect(s.events.filter((e) => e.startsWith("write"))).toHaveLength(3);
    expect(s.sleeps[0]).toBe(5000);
  });

  it("falls back to the dialog when no download starts in 120 s", async () => {
    const s = setup();
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("dialog");
    expect(s.events).toContain("dialog 620");
    const pollSleeps = s.sleeps.filter((ms) => ms === 2000);
    expect(pollSleeps.length * 2000).toBe(120000);
  });

  it("returns queued as soon as a download starts", async () => {
    const s = setup({ startedAfter: 3 });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("queued");
    expect(s.polls()).toBe(4);
  });

  it("rejects app ids that are not all digits", async () => {
    const s = setup({ startedAfter: 0 });
    for (const bad of ["1/../x", '1"', "", "12a", "-1"]) {
      await expect(s.installer.install(bad, "X", LIB)).rejects.toThrow();
    }
    expect(s.events).toEqual([]);
  });

  it("recovers when the restart batch fails", async () => {
    const s = setup({ startedAfter: 0, failSleepOnce: true });
    await expect(s.installer.install("1", "A", LIB)).rejects.toThrow("sleep failed");
    expect(await s.installer.install("2", "B", LIB)).toBe("queued");
  });
});
