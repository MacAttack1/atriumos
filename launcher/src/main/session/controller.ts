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

/** Successful polls in a row without the game's window before a running session ends. */
const ABSENT_POLLS_TO_END = 3;

/** State machine: home | launching | inGame | overlay. */
export class SessionController {
  state: SessionState = { kind: "home" };
  readonly pollMs: number;
  private readonly launchTimeoutMs: number;
  private appId: string | null = null;
  private connecting = false;
  private ticking = false;
  private absentPolls = 0; // successful polls in a row where the running game's window was missing
  private modal = false; // a renderer modal (Quick Menu) is open over the overlay panel
  private token = 0; // bumped on every launch/reset; stale async steps bail out

  constructor(private readonly d: ControllerDeps) {
    this.pollMs = d.pollMs ?? 1000;
    this.launchTimeoutMs = d.launchTimeoutMs ?? 90000;
  }

  private set(s: SessionState): void {
    if (s.kind !== "overlay") this.modal = false;
    this.state = s;
    this.d.emit(s);
  }

  async launch(game: Game): Promise<void> {
    if (this.state.kind !== "home") return;
    const tok = ++this.token;
    this.appId = game.appId;
    this.set({ kind: "launching", gameId: game.id, since: this.d.now() });
    this.d.steam.launch(game.appId);
    await this.d.input?.setMode("pass");
    if (tok !== this.token) return;
    await this.d.gamescope.showOverlay(this.d.windowId, false);
    if (tok !== this.token) return;
    await this.d.gamescope.focusApp(Number(game.appId));
  }

  async onInput(a: InputAction): Promise<void> {
    const s = this.state;
    if (s.kind === "inGame" && a === "home") {
      const tok = this.token;
      this.set({ kind: "overlay", gameId: s.gameId });
      await this.d.input?.setMode("all");
      if (tok !== this.token) return;
      await this.d.gamescope.showOverlay(this.d.windowId, true);
    } else if (s.kind === "overlay" && (a === "home" || (a === "back" && !this.modal))) {
      await this.resume();
    }
  }

  /**
   * The renderer reports a modal (the Quick Menu) open over the overlay panel. While it is open,
   * `back` belongs to the renderer (it closes the modal); `home` still returns to the game.
   * Ignored outside the overlay, and cleared whenever the session leaves it.
   */
  setModal(open: boolean): void {
    this.modal = open && this.state.kind === "overlay";
  }

  /** Leaves the overlay and returns to the running game. No-op elsewhere. */
  async resume(): Promise<void> {
    const s = this.state;
    if (s.kind !== "overlay") return;
    const tok = this.token;
    this.set({ kind: "inGame", gameId: s.gameId });
    await this.d.input?.setMode("pass");
    if (tok !== this.token) return;
    await this.d.gamescope.showOverlay(this.d.windowId, false);
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const s = this.state;
      const appId = this.appId;
      const tok = this.token;
      if (s.kind === "home" || appId === null) return;
      const apps = await this.d.gamescope.focusableApps();
      if (tok !== this.token || this.state !== s) return; // session changed during the poll
      // null: the read failed or timed out, which says nothing about the game. It neither counts nor clears.
      const present = apps === null ? null : apps.includes(Number(appId));
      if (s.kind === "launching") {
        if (present) { this.absentPolls = 0; this.set({ kind: "inGame", gameId: s.gameId }); }
        else if (this.d.now() - s.since >= this.launchTimeoutMs) await this.reset();
      } else if (present === true) {
        this.absentPolls = 0;
      } else if (present === false && ++this.absentPolls >= ABSENT_POLLS_TO_END) {
        await this.reset();
      }
    } finally {
      this.ticking = false;
    }
  }

  async closeGame(): Promise<void> {
    const appId = this.appId;
    if (appId === null || this.state.kind === "home") return;
    const tok = this.token;
    try {
      await this.d.steam.closeGame(appId);
    } finally {
      if (tok === this.token) await this.reset();
    }
  }

  private async reset(): Promise<void> {
    this.token++;
    this.absentPolls = 0;
    const tok = this.token;
    this.appId = null;
    this.set({ kind: "home" });
    await this.d.gamescope.focusLauncher();
    if (tok !== this.token) return;
    await this.d.gamescope.showOverlay(this.d.windowId, false);
    if (tok !== this.token) return;
    await this.d.input?.setMode("all");
  }

  /** Shows Steam's sign-in above the launcher, then always restores the launcher. Home only. */
  async connectSteam(): Promise<void> {
    if (this.connecting || this.state.kind !== "home") return;
    this.connecting = true;
    const { gamescope, steam } = this.d;
    let signedIn = false;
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
      if (found) {
        for (let t = 0; t < 600_000 && !signedIn; t += 2000) {
          signedIn = (await steam.state()).signedIn;
          if (!signedIn) await sleep(2000);
        }
      }
    } finally {
      this.connecting = false;
      try { await gamescope.clearFocusWindow(); } catch (e) { console.error("clearFocusWindow failed", e); }
      // Do not steal focus from a game started while sign-in was open.
      if (this.state.kind === "home") {
        try { await gamescope.focusLauncher(); } catch (e) { console.error("focusLauncher failed", e); }
      }
    }
    if (signedIn) await steam.startHidden();
  }
}
