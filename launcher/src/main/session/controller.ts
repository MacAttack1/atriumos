import type { Game, SessionState, InputAction } from "../../shared/types";
import type { Gamescope } from "../gamescope/gamescope";
import type { InputPlumber } from "../input/inputplumber";
import type { SteamClient } from "../steam/client";

export interface ControllerDeps {
  gamescope: Gamescope;
  input: InputPlumber | null;
  steam: SteamClient;
  windowId: number;
  now: () => number;
  emit: (s: SessionState) => void;
  pollMs?: number;
  launchTimeoutMs?: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** State machine: home | launching | inGame | overlay. */
export class SessionController {
  state: SessionState = { kind: "home" };
  readonly pollMs: number;
  private readonly launchTimeoutMs: number;
  private appId: string | null = null;
  private connecting = false;
  private ticking = false;

  constructor(private readonly d: ControllerDeps) {
    this.pollMs = d.pollMs ?? 1000;
    this.launchTimeoutMs = d.launchTimeoutMs ?? 90000;
  }

  private set(s: SessionState): void {
    this.state = s;
    this.d.emit(s);
  }

  async launch(game: Game): Promise<void> {
    if (this.state.kind !== "home") return;
    this.appId = game.appId;
    this.set({ kind: "launching", gameId: game.id, since: this.d.now() });
    this.d.steam.launch(game.appId);
    await this.d.input?.setMode("pass");
    await this.d.gamescope.showOverlay(this.d.windowId, false);
    await this.d.gamescope.focusApp(Number(game.appId));
  }

  async onInput(a: InputAction): Promise<void> {
    const s = this.state;
    if (s.kind === "inGame" && a === "home") {
      this.set({ kind: "overlay", gameId: s.gameId });
      await this.d.input?.setMode("all");
      await this.d.gamescope.showOverlay(this.d.windowId, true);
    } else if (s.kind === "overlay" && (a === "home" || a === "back")) {
      await this.resume();
    }
  }

  /** Leaves the overlay and returns to the running game. No-op elsewhere. */
  async resume(): Promise<void> {
    const s = this.state;
    if (s.kind !== "overlay") return;
    this.set({ kind: "inGame", gameId: s.gameId });
    await this.d.input?.setMode("pass");
    await this.d.gamescope.showOverlay(this.d.windowId, false);
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const s = this.state;
      if (s.kind === "home" || this.appId === null) return;
      const apps = await this.d.gamescope.focusableApps();
      const present = apps.includes(Number(this.appId));
      if (s.kind === "launching") {
        if (present) this.set({ kind: "inGame", gameId: s.gameId });
        else if (this.d.now() - s.since >= this.launchTimeoutMs) await this.reset();
      } else if (!present) {
        await this.reset();
      }
    } finally {
      this.ticking = false;
    }
  }

  async closeGame(): Promise<void> {
    if (this.appId !== null && this.state.kind !== "home") {
      await this.d.steam.closeGame(this.appId);
      await this.reset();
    }
  }

  private async reset(): Promise<void> {
    this.appId = null;
    this.set({ kind: "home" });
    await this.d.gamescope.focusLauncher();
    await this.d.gamescope.showOverlay(this.d.windowId, false);
    await this.d.input?.setMode("all");
  }

  /** Shows Steam's sign-in above the launcher, then restores the launcher. */
  async connectSteam(): Promise<void> {
    if (this.connecting) return;
    this.connecting = true;
    const { gamescope, steam } = this.d;
    try {
      steam.connect();
      let found = false;
      for (let t = 0; t < 30_000 && !found; t += 1000) {
        const id = await gamescope.findWindowByClass("steam");
        if (id !== null) {
          await gamescope.focusWindow(id);
          found = true;
        } else await sleep(1000);
      }
      let signedIn = false;
      if (found) {
        for (let t = 0; t < 600_000 && !signedIn; t += 2000) {
          signedIn = (await steam.state()).signedIn;
          if (!signedIn) await sleep(2000);
        }
      }
      await gamescope.clearFocusWindow();
      await gamescope.focusLauncher();
      if (signedIn) await steam.startHidden();
    } finally {
      this.connecting = false;
    }
  }
}
