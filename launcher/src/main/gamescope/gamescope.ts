import type { Runner } from "../exec";

export const OVERLAY_APP_ID = 769;

const TIMEOUT_MS = 2000;

/** Controls gamescope through X properties, set and read with xprop. */
export class Gamescope {
  constructor(
    private readonly run: Runner,
    private readonly display?: string,
  ) {}

  private xprop(args: string[]) {
    const full = this.display ? ["-display", this.display, ...args] : args;
    return this.run("xprop", full, { timeoutMs: TIMEOUT_MS });
  }

  private async set(target: string[], atom: string, values: number[]): Promise<void> {
    await this.xprop([...target, "-f", atom, "32c", "-set", atom, values.join(",")]);
  }

  private win(id: number): string[] {
    return ["-id", String(id)];
  }

  async init(windowId: number): Promise<void> {
    await this.set(this.win(windowId), "STEAM_GAME", [OVERLAY_APP_ID]);
    await this.set(this.win(windowId), "STEAM_INPUT_FOCUS", [1]);
    await this.set(["-root"], "GAMESCOPECTRL_BASELAYER_APPID", [OVERLAY_APP_ID]);
  }

  async showOverlay(windowId: number, on: boolean): Promise<void> {
    const v = on ? 1 : 0;
    await this.set(this.win(windowId), "STEAM_OVERLAY", [v]);
    await this.set(this.win(windowId), "STEAM_INPUT_FOCUS", [v]);
  }

  async focusApp(appId: number): Promise<void> {
    await this.set(["-root"], "GAMESCOPECTRL_BASELAYER_APPID", [appId, OVERLAY_APP_ID]);
  }

  async focusLauncher(): Promise<void> {
    await this.set(["-root"], "GAMESCOPECTRL_BASELAYER_APPID", [OVERLAY_APP_ID]);
  }

  async focusWindow(windowId: number): Promise<void> {
    await this.set(["-root"], "GAMESCOPECTRL_BASELAYER_WINDOW", [windowId]);
  }

  async clearFocusWindow(): Promise<void> {
    await this.xprop(["-root", "-remove", "GAMESCOPECTRL_BASELAYER_WINDOW"]);
  }

  /** The property's numbers; [] when it is not set; null when xprop failed (unknown). */
  private async readCardinals(target: string[], atom: string): Promise<number[] | null> {
    let r: Awaited<ReturnType<Runner>>;
    try { r = await this.xprop([...target, atom]); } catch { return null; }
    if (r.code !== 0) return null;
    const m = /\(CARDINAL\)\s*=\s*(.+)/.exec(r.stdout);
    if (!m) return [];
    return m[1]
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .map(Number);
  }

  /** App ids gamescope can focus; null when the read failed or timed out (not the same as "none"). */
  focusableApps(): Promise<number[] | null> {
    return this.readCardinals(["-root"], "GAMESCOPE_FOCUSABLE_APPS");
  }

  async findWindowByClass(cls: string): Promise<number | null> {
    const want = cls.toLowerCase();
    const ids = (await this.readCardinals(["-root"], "GAMESCOPE_FOCUSABLE_WINDOWS")) ?? [];
    for (const id of ids) {
      const r = await this.xprop([...this.win(id), "WM_CLASS"]);
      if (r.code !== 0) continue;
      const m = /WM_CLASS\(STRING\)\s*=\s*(.+)/.exec(r.stdout);
      if (!m) continue;
      const names = [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1].toLowerCase());
      if (names.includes(want)) return id;
    }
    return null;
  }
}
