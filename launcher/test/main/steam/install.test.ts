import { describe, it, expect } from "vitest";
import { manifestText, SteamInstaller, type DialogOutcome } from "../../../src/main/steam/install";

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

/** What Steam writes back once it has taken the manifest over: still no bytes, but its own fields. */
const adopted = (text: string) => text.replace('"LastUpdated"\t\t"0"', '"LastUpdated"\t\t"1765000000"');

function setup(opts: {
  /** Steam rewrites the manifest after this many reads of it. */
  adoptAfter?: number;
  existing?: string[];
  failSleepOnce?: boolean;
  failRestart?: boolean;
  dialog?: DialogOutcome;
  /** Runs while the dialog is up, before it reports its outcome. */
  duringDialog?: (files: Map<string, { text: string; mode: number }>) => void;
} = {}) {
  let failSleep = opts.failSleepOnce ?? false;
  const files = new Map<string, { text: string; mode: number }>();
  for (const f of opts.existing ?? []) files.set(f, { text: "", mode: 0o644 });
  const events: string[] = [];
  const sleeps: number[] = [];
  let reads = 0;
  const installer = new SteamInstaller({
    restartSteam: async () => {
      events.push("restart");
      if (opts.failRestart) throw new Error("steam would not start");
    },
    writeFile: async (p, text, mode) => { files.set(p, { text, mode }); events.push("write " + p); },
    readFile: async (p) => {
      const f = files.get(p);
      if (!f) throw new Error("ENOENT");
      reads++;
      if (opts.adoptAfter !== undefined && reads > opts.adoptAfter) f.text = adopted(f.text);
      return f.text;
    },
    removeFile: async (p) => { files.delete(p); events.push("remove " + p); },
    exists: async (p) => files.has(p),
    sleep: async (ms) => {
      if (failSleep) { failSleep = false; throw new Error("sleep failed"); }
      sleeps.push(ms);
    },
    showDialog: async (id, started) => {
      events.push("dialog " + id);
      opts.duringDialog?.(files);
      if (opts.dialog === undefined) return (await started()) ? "started" : "timeout";
      return opts.dialog;
    },
  });
  return { installer, files, events, sleeps, polls: () => reads };
}

const LIB = "/lib";
const acf = (id: string) => `/lib/steamapps/appmanifest_${id}.acf`;

describe("SteamInstaller", () => {
  it("writes the manifest and restarts Steam once", async () => {
    const s = setup({ adoptAfter: 0 });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("queued");
    expect(s.files.get(acf("620"))).toEqual({ text: adopted(manifestText("620", "Portal 2")), mode: 0o644 });
    expect(s.events.filter((e) => e === "restart")).toHaveLength(1);
    expect(s.events.indexOf("write " + acf("620"))).toBeLessThan(s.events.indexOf("restart"));
    expect(s.events.some((e) => e.startsWith("dialog"))).toBe(false);
  });

  it("second install of the same game is a no-op", async () => {
    const s = setup({ adoptAfter: 0 });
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
    const s = setup({ adoptAfter: 0 });
    const r = await Promise.all([s.installer.install("9", "N", LIB), s.installer.install("9", "N", LIB)]);
    expect(r.sort()).toEqual(["alreadyQueued", "queued"]);
    expect(s.events.filter((e) => e.startsWith("write"))).toHaveLength(1);
  });

  it("installs within 5 s share one restart", async () => {
    const s = setup({ adoptAfter: 0 });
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

  it("falls back to the dialog when Steam does not take the manifest over in 120 s", async () => {
    const s = setup({ dialog: "started" });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("dialog");
    expect(s.events).toContain("dialog 620");
    const pollSleeps = s.sleeps.filter((ms) => ms === 2000);
    expect(pollSleeps.length * 2000).toBe(120000);
  });

  it("returns queued as soon as Steam rewrites the manifest", async () => {
    const s = setup({ adoptAfter: 3 });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("queued");
    expect(s.polls()).toBe(4);
  });

  it("a game queued behind another download (rewritten with no bytes, new LastUpdated) is queued: no dialog (R5)", async () => {
    const s = setup({ adoptAfter: 1 });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("queued");
    const text = s.files.get(acf("620"))!.text;
    expect(text).toContain('"BytesToDownload"\t\t"0"');
    expect(text).toContain('"BytesDownloaded"\t\t"0"');
    expect(s.events.some((e) => e.startsWith("dialog"))).toBe(false);
  });

  for (const outcome of ["cancelled", "timeout", "notShown"] as const) {
    it(`a dialog that ends ${outcome} removes the untouched manifest and reports notStarted`, async () => {
      const s = setup({ dialog: outcome });
      expect(await s.installer.install("620", "Portal 2", LIB)).toBe("notStarted");
      expect(s.files.has(acf("620"))).toBe(false);
      expect(s.events).toContain("remove " + acf("620"));
    });
  }

  it("a manifest Steam changed while the dialog was up is kept", async () => {
    const s = setup({ dialog: "cancelled", duringDialog: (f) => { const m = f.get(acf("620"))!; m.text = adopted(m.text); } });
    expect(await s.installer.install("620", "Portal 2", LIB)).toBe("queued");
    expect(s.files.has(acf("620"))).toBe(true);
    expect(s.events.some((e) => e.startsWith("remove"))).toBe(false);
  });

  it("a failed Steam restart removes the untouched manifest and rejects", async () => {
    const s = setup({ failRestart: true });
    await expect(s.installer.install("620", "Portal 2", LIB)).rejects.toThrow("steam would not start");
    expect(s.files.has(acf("620"))).toBe(false);
    // and a later Install of the same game is not alreadyQueued
    const t = setup({ adoptAfter: 0 });
    expect(await t.installer.install("620", "Portal 2", LIB)).toBe("queued");
  });

  it("rejects app ids that are not all digits", async () => {
    const s = setup({ adoptAfter: 0 });
    for (const bad of ["1/../x", '1"', "", "12a", "-1"]) {
      await expect(s.installer.install(bad, "X", LIB)).rejects.toThrow();
    }
    expect(s.events).toEqual([]);
  });

  it("recovers when the restart batch fails", async () => {
    const s = setup({ adoptAfter: 1, failSleepOnce: true }); // the cleanup read sees our own text
    await expect(s.installer.install("1", "A", LIB)).rejects.toThrow("sleep failed");
    expect(s.files.has(acf("1"))).toBe(false);
    expect(await s.installer.install("2", "B", LIB)).toBe("queued");
  });
});
