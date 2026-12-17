import { describe, expect, it } from "vitest";
import { Gamescope, OVERLAY_APP_ID } from "../../src/main/gamescope/gamescope";
import type { Runner } from "../../src/main/exec";

type Call = { cmd: string; args: string[]; timeoutMs?: number };
function fake(responses: Record<string, { code: number; stdout: string }> = {}) {
  const calls: Call[] = [];
  const run: Runner = async (cmd, args, opts) => {
    calls.push({ cmd, args, timeoutMs: opts?.timeoutMs });
    const key = args.join(" ");
    const r = Object.entries(responses).find(([k]) => key.includes(k))?.[1];
    return { code: r?.code ?? 0, stdout: r?.stdout ?? "", stderr: "" };
  };
  return { run, calls };
}

describe("Gamescope", () => {
  it("exports overlay id 769", () => expect(OVERLAY_APP_ID).toBe(769));

  it("init sets three props in order", async () => {
    const { run, calls } = fake();
    await new Gamescope(run).init(0x400001);
    expect(calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ["xprop", "-id", "4194305", "-f", "STEAM_GAME", "32c", "-set", "STEAM_GAME", "769"],
      ["xprop", "-id", "4194305", "-f", "STEAM_INPUT_FOCUS", "32c", "-set", "STEAM_INPUT_FOCUS", "1"],
      ["xprop", "-root", "-f", "GAMESCOPECTRL_BASELAYER_APPID", "32c", "-set", "GAMESCOPECTRL_BASELAYER_APPID", "769"],
    ]);
    expect(calls.every((c) => c.timeoutMs === 2000)).toBe(true);
  });

  it("puts -display first when given", async () => {
    const { run, calls } = fake();
    await new Gamescope(run, ":1").focusLauncher();
    expect(calls[0].args.slice(0, 3)).toEqual(["-display", ":1", "-root"]);
  });

  it("showOverlay toggles both props", async () => {
    const { run, calls } = fake();
    await new Gamescope(run).showOverlay(5, true);
    await new Gamescope(run).showOverlay(5, false);
    expect(calls.map((c) => c.args.slice(-3).join(" "))).toEqual([
      "-set STEAM_OVERLAY 1", "-set STEAM_INPUT_FOCUS 1",
      "-set STEAM_OVERLAY 0", "-set STEAM_INPUT_FOCUS 0",
    ]);
  });

  it("focusApp sets appId,769", async () => {
    const { run, calls } = fake();
    await new Gamescope(run).focusApp(620);
    expect(calls[0].args).toEqual(["-root", "-f", "GAMESCOPECTRL_BASELAYER_APPID", "32c", "-set", "GAMESCOPECTRL_BASELAYER_APPID", "620,769"]);
  });

  it("focusWindow sets and clearFocusWindow removes", async () => {
    const { run, calls } = fake();
    const g = new Gamescope(run);
    await g.focusWindow(99);
    await g.clearFocusWindow();
    expect(calls[0].args).toEqual(["-root", "-f", "GAMESCOPECTRL_BASELAYER_WINDOW", "32c", "-set", "GAMESCOPECTRL_BASELAYER_WINDOW", "99"]);
    expect(calls[1].args).toEqual(["-root", "-remove", "GAMESCOPECTRL_BASELAYER_WINDOW"]);
  });

  it("setters swallow failures", async () => {
    const { run } = fake({ xprop: { code: 1, stdout: "" } });
    await expect(new Gamescope(run).focusLauncher()).resolves.toBeUndefined();
  });

  it("focusableApps parses", async () => {
    const { run, calls } = fake({ GAMESCOPE_FOCUSABLE_APPS: { code: 0, stdout: "GAMESCOPE_FOCUSABLE_APPS(CARDINAL) = 769, 620\n" } });
    expect(await new Gamescope(run).focusableApps()).toEqual([769, 620]);
    expect(calls[0].args).toEqual(["-root", "GAMESCOPE_FOCUSABLE_APPS"]);
    expect(calls[0].timeoutMs).toBe(2000);
  });

  it("focusableApps -> [] when the property is not set (a successful read)", async () => {
    const r = { code: 0, stdout: "GAMESCOPE_FOCUSABLE_APPS:  not found.\n" };
    expect(await new Gamescope(fake({ GAMESCOPE_FOCUSABLE_APPS: r }).run).focusableApps()).toEqual([]);
  });

  it("focusableApps -> null (unknown, not absent) when xprop fails or times out", async () => {
    for (const r of [{ code: 1, stdout: "" }, { code: 124, stdout: "" }]) {
      expect(await new Gamescope(fake({ GAMESCOPE_FOCUSABLE_APPS: r }).run).focusableApps()).toBeNull();
    }
    const throws = async () => { throw new Error("spawn failed"); };
    expect(await new Gamescope(throws as never).focusableApps()).toBeNull();
  });

  it("findWindowByClass matches case-insensitively on either string, skipping unreadable", async () => {
    const { run } = fake({
      "-root GAMESCOPE_FOCUSABLE_WINDOWS": { code: 0, stdout: "GAMESCOPE_FOCUSABLE_WINDOWS(CARDINAL) = 10, 20, 30\n" },
      "-id 10 WM_CLASS": { code: 1, stdout: "" },
      "-id 20 WM_CLASS": { code: 0, stdout: 'WM_CLASS(STRING) = "steamwebhelper", "Steam"\n' },
      "-id 30 WM_CLASS": { code: 0, stdout: 'WM_CLASS(STRING) = "other", "other"\n' },
    });
    const g = new Gamescope(run);
    expect(await g.findWindowByClass("steam")).toBe(20);
    expect(await g.findWindowByClass("nope")).toBeNull();
  });

  // Steam marks its own windows with gamescope's reserved app id 769, which the launcher also
  // uses; Big Picture would then take the screen. Other windows claiming 769 are moved to 7769.
  describe("retagSteamWindows", () => {
    const focusable = (ids: number[]) => ({ code: 0, stdout: `GAMESCOPE_FOCUSABLE_WINDOWS(CARDINAL) = ${ids.join(", ")}\n` });
    function world(steamGame: Record<number, string>, ids = [42, 100, 200]) {
      const calls: string[][] = [];
      const run: Runner = async (_cmd, args) => {
        calls.push(args);
        if (args.includes("GAMESCOPE_FOCUSABLE_WINDOWS")) return { ...focusable(ids), stderr: "" };
        const id = Number(args[args.indexOf("-id") + 1]);
        if (args.includes("-set")) return { code: 0, stdout: "", stderr: "" };
        const v = steamGame[id];
        if (v === "fail") return { code: 1, stdout: "", stderr: "BadWindow" };
        return { code: 0, stdout: v === undefined ? "STEAM_GAME:  not found.\n" : `STEAM_GAME(CARDINAL) = ${v}\n`, stderr: "" };
      };
      return { run, calls, sets: () => calls.filter((a) => a.includes("-set")) };
    }

    it("moves other windows that claim 769 to 7769, leaving the launcher and games alone", async () => {
      const w = world({ 42: "769", 100: "769", 200: "620" });
      const n = await new Gamescope(w.run).retagSteamWindows(42);
      expect(n).toBe(1);
      expect(w.sets()).toEqual([["-id", "100", "-f", "STEAM_GAME", "32c", "-set", "STEAM_GAME", "7769"]]);
    });

    it("looks at each window once, so a quiet screen costs one xprop per poll", async () => {
      const w = world({ 100: "769", 200: "620" });
      const gs = new Gamescope(w.run);
      await gs.retagSteamWindows(42);
      w.calls.length = 0;
      await gs.retagSteamWindows(42);
      expect(w.calls).toHaveLength(1);
    });

    it("a window whose read failed is tried again next poll", async () => {
      const steamGame: Record<number, string> = { 100: "fail" };
      const w = world(steamGame, [42, 100]);
      const gs = new Gamescope(w.run);
      expect(await gs.retagSteamWindows(42)).toBe(0);
      steamGame[100] = "769";
      expect(await gs.retagSteamWindows(42)).toBe(1);
    });
  });
});

