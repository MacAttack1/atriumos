import type { BusyState, Game, SessionState, InputAction } from "../../shared/types";
import type { Gamescope } from "../gamescope/gamescope";
import type { InputPlumber } from "../input/inputplumber";
import type { SteamClient } from "../steam/client";
import type { DialogOutcome } from "../steam/install";

export interface ControllerDeps {
  gamescope: Gamescope;
  input: InputPlumber | null;
  steam: SteamClient;
  windowId: number;
  now: () => number;
  emit: (s: SessionState) => void;
  /** A Steam window is being opened or is framed above the launcher (null: none). */
  emitBusy?: (b: BusyState) => void;
  pollMs?: number;
  launchTimeoutMs?: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Successful polls in a row without the game's window before a running session ends. */
const ABSENT_POLLS_TO_END = 3;
/** After a launch times out, how long its window is still looked for (first-run shader caches, Proton set-up). */
const LATE_WINDOW_MS = 10 * 60_000;

/** State machine: home | launching | inGame | overlay. */
export class SessionController {
  state: SessionState = { kind: "home" };
  readonly pollMs: number;
  private readonly launchTimeoutMs: number;
  private appId: string | null = null;
  private connecting = false;
  private ticking = false;
  /** A launch that timed out: if its window appears within the watch, the session adopts it. */
  private late: { appId: string; gameId: string; until: number } | null = null;
  /** Successful polls in a row where the running game's window was missing. */
  private absentPolls = 0;
  /** While a framed Steam window is open (or being opened): Back cancels it too, not only Guide. */
  private cancelOnBack = false;
  /** Set while a framed Steam window is open or being opened: cancels it. */
  private cancelSignIn: (() => void) | null = null;
  /** A Steam restart in progress; a launch waits for it. */
  private restarting: Promise<void> | null = null;
  /** A restart waiting for the right moment; later requests share it. */
  private waitingRestart: { done: Promise<void>; waiting: boolean } | null = null;
  private modal = false; // a renderer modal (Quick Menu) is open over the overlay panel
  private token = 0; // bumped on every launch/reset; stale async steps bail out
  /** Every transition's side effects (InputPlumber mode, gamescope properties) run one transition at a time. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly d: ControllerDeps) {
    this.pollMs = d.pollMs ?? 1000;
    this.launchTimeoutMs = d.launchTimeoutMs ?? 90000;
  }

  /** True while a Steam window is framed above the launcher (sign-in, web sign-in, install dialog). */
  get busy(): boolean {
    return this.connecting;
  }

  /** InputPlumber connects after the window is up (wire start); until then input is null. */
  attachInput(input: InputPlumber): void {
    this.d.input = input;
  }

  private set(s: SessionState): void {
    if (s.kind !== "overlay") this.modal = false;
    this.state = s;
    this.d.emit(s);
  }

  /**
   * Queues a transition's side effects behind every earlier transition's, so fast presses (a Home
   * double-tap) can never interleave their D-Bus and X property writes: the last transition's
   * effects always land last. Steps stop early once the session they belong to has ended (token).
   */
  private effects(tok: number, steps: Array<() => Promise<unknown> | undefined>): Promise<void> {
    const run = async () => {
      for (const step of steps) {
        if (tok !== this.token) return;
        await step();
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async launch(game: Game): Promise<void> {
    if (this.state.kind !== "home") return;
    const tok = ++this.token;
    this.appId = game.appId;
    this.late = null;
    const restart = this.restarting;
    this.set({ kind: "launching", gameId: game.id, since: this.d.now(), ...(restart ? { steamRestarting: true as const } : {}) });
    if (restart) {
      // Never launch into a Steam that is shutting down: wait until it is back.
      await restart.catch(() => {});
      if (tok !== this.token) return;
      this.set({ kind: "launching", gameId: game.id, since: this.d.now() });
    }
    this.d.steam.launch(game.appId);
    await this.effects(tok, [
      () => this.d.input?.setMode("pass"),
      () => this.d.gamescope.showOverlay(this.d.windowId, false),
      () => this.d.gamescope.focusApp(Number(game.appId)),
    ]);
  }

  /**
   * Input from InputPlumber. In a game the device is in pass mode with Guide as its activation:
   * pressing Guide switches the device to ALL by itself, so a Guide press (home, or the Guide+A
   * quick chord) must always end somewhere the launcher can be driven, or back in pass mode.
   */
  async onInput(a: InputAction): Promise<void> {
    const s = this.state;
    const guide = a === "home" || a === "quick";
    if (this.cancelSignIn && (guide || (a === "back" && this.cancelOnBack))) {
      this.cancelSignIn();
      return;
    }
    if (s.kind === "inGame" && guide) {
      const tok = this.token;
      this.set(a === "quick" ? { kind: "overlay", gameId: s.gameId, quick: true } : { kind: "overlay", gameId: s.gameId });
      await this.effects(tok, [
        () => this.d.input?.setMode("all"),
        () => this.d.gamescope.showOverlay(this.d.windowId, true),
      ]);
    } else if (s.kind === "launching" && guide) {
      // Nothing to show yet: give the starting game its controller back.
      await this.effects(this.token, [() => this.d.input?.setMode("pass")]);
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
    await this.effects(tok, [
      () => this.d.input?.setMode("pass"),
      () => this.d.gamescope.showOverlay(this.d.windowId, false),
    ]);
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      try { await this.d.gamescope.retagSteamWindows(this.d.windowId); } catch (e) { console.error("atrium: retagSteamWindows failed", e); }
      const s = this.state;
      const appId = this.appId;
      const tok = this.token;
      if (s.kind === "home") { await this.watchLate(); return; }
      if (appId === null) return;
      const apps = await this.d.gamescope.focusableApps();
      if (tok !== this.token || this.state !== s) return; // session changed during the poll
      // null: the read failed or timed out, which says nothing about the game. It neither counts nor clears.
      const present = apps === null ? null : apps.includes(Number(appId));
      if (s.kind === "launching") {
        if (present) { this.absentPolls = 0; this.set({ kind: "inGame", gameId: s.gameId }); }
        else if (this.d.now() - s.since >= this.launchTimeoutMs) {
          // Home shows now, but the game may still be starting: keep looking for its window.
          this.late = { appId, gameId: s.gameId, until: this.d.now() + LATE_WINDOW_MS };
          await this.reset();
        }
      } else if (present === true) {
        this.absentPolls = 0;
      } else if (present === false && ++this.absentPolls >= ABSENT_POLLS_TO_END) {
        await this.reset();
      }
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Restarts Steam hidden (so it reads new app manifests), but only at home with no Steam window
   * framed and no timed-out launch still being watched for its window (a slow first Proton start):
   * a restart would close a running or starting game, or the window. Until then it polls every
   * pollMs (the late watch bounds the wait to 10 minutes). Callers that arrive while a restart waits
   * share it; restarts never overlap; a launch meanwhile waits for the restart to finish.
   */
  restartSteam(): Promise<void> {
    if (this.waitingRestart) return this.waitingRestart.done;
    const entry: { done: Promise<void>; waiting: boolean } = { done: Promise.resolve(), waiting: true };
    entry.done = (async () => {
      await Promise.resolve(); // `entry` is registered before the first check

      for (;;) {
        if (this.restarting) { await this.restarting.catch(() => {}); continue; }
        const lateWatched = this.late !== null && this.d.now() <= this.late.until;
        if (this.state.kind === "home" && !this.connecting && !lateWatched) break;
        await sleep(this.pollMs);
      }
      // From here a new request needs its own restart (its manifest may be written after this one starts).
      entry.waiting = false;
      if (this.waitingRestart === entry) this.waitingRestart = null;
      const r = this.d.steam.restartHidden();
      this.restarting = r;
      try {
        await r;
      } finally {
        if (this.restarting === r) this.restarting = null;
      }
    })();
    if (entry.waiting) this.waitingRestart = entry;
    return entry.done;
  }

  /** At home: adopts the window of a launch that timed out, if it appears within the watch. */
  private async watchLate(): Promise<void> {
    const late = this.late;
    if (!late || this.connecting) return;
    if (this.d.now() > late.until) { this.late = null; return; }
    const tok = this.token;
    const apps = await this.d.gamescope.focusableApps();
    if (tok !== this.token || this.state.kind !== "home" || this.late !== late) return;
    if (!apps?.includes(Number(late.appId))) return;
    this.late = null;
    const t = ++this.token;
    this.appId = late.appId;
    this.absentPolls = 0;
    this.set({ kind: "inGame", gameId: late.gameId });
    await this.effects(t, [
      () => this.d.input?.setMode("pass"),
      () => this.d.gamescope.showOverlay(this.d.windowId, false),
      () => this.d.gamescope.focusApp(Number(late.appId)),
    ]);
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
    await this.effects(tok, [
      () => this.d.gamescope.focusLauncher(),
      () => this.d.gamescope.showOverlay(this.d.windowId, false),
      () => this.d.input?.setMode("all"),
    ]);
  }

  /**
   * Shared framing for every Steam window shown above the launcher, home only: finds the window,
   * focuses it, optionally hands the controller to it (pass mode, Guide as the activation), runs
   * `run` until it finishes or the user cancels (Guide, and Back when `cancelOnBack`), then always
   * clears the focus, returns to the launcher (unless a game started meanwhile) and restores mode "all".
   * The user can cancel from the start, also while the window is still being looked for; the renderer
   * is told (emitBusy) so it can say what is happening and that Home cancels.
   * Returns "unavailable" without doing anything when another window is already up or the session is
   * not home, "notShown" when no window was found, else "canceled" or "done".
   */
  private async frame(o: {
    flow: NonNullable<BusyState>["flow"];
    find: (c: FrameControl) => Promise<number | null>;
    pass: boolean;
    cancelOnBack?: boolean;
    onCancel?: () => void;
    run: (c: FrameControl) => Promise<void>;
  }): Promise<"unavailable" | "notShown" | "canceled" | "done"> {
    if (this.connecting || this.state.kind !== "home") return "unavailable";
    this.connecting = true;
    const { gamescope } = this.d;
    let canceled = false;
    let wake: (() => void) | null = null;
    const wait = (ms: number) => new Promise<void>((r) => {
      if (canceled) { r(); return; }
      const h = setTimeout(() => { wake = null; r(); }, ms);
      wake = () => { clearTimeout(h); wake = null; r(); };
    });
    const control: FrameControl = { canceled: () => canceled, wait };
    this.cancelOnBack = o.cancelOnBack === true;
    this.cancelSignIn = () => { canceled = true; o.onCancel?.(); wake?.(); };
    let shown = false;
    let result: "notShown" | "canceled" | "done" = "notShown";
    this.busy$({ flow: o.flow, phase: "opening" });
    try {
      const id = await o.find(control);
      if (canceled) {
        result = "canceled";
      } else if (id !== null) {
        await gamescope.focusWindow(id);
        shown = true;
        this.busy$({ flow: o.flow, phase: "open" });
        if (o.pass) await this.effects(this.token, [() => this.d.input?.setMode("pass")]);
        await o.run(control);
        result = canceled ? "canceled" : "done";
      }
    } finally {
      this.cancelSignIn = null;
      this.cancelOnBack = false;
      this.connecting = false;
      this.busy$(null);
      try { await gamescope.clearFocusWindow(); } catch (e) { console.error("clearFocusWindow failed", e); }
      // Do not steal focus from a game started while the window was open.
      if (this.state.kind === "home") {
        try { await gamescope.focusLauncher(); } catch (e) { console.error("focusLauncher failed", e); }
        if (shown && o.pass) {
          try { await this.effects(this.token, [() => this.d.input?.setMode("all")]); } catch (e) { console.error("setMode failed", e); }
        }
      }
    }
    return result;
  }

  private busy$(b: BusyState): void {
    try { this.d.emitBusy?.(b); } catch (e) { console.error("atrium: emitBusy failed", e); }
  }

  /** Looks for Steam's window every second; stops early when the user cancels. */
  private async findSteamWindow(timeoutMs: number, c: FrameControl): Promise<number | null> {
    for (let t = 0; t < timeoutMs && !c.canceled(); t += 1000) {
      const id = await this.d.gamescope.findWindowByClass("steam");
      if (id !== null || c.canceled()) return id;
      await c.wait(1000);
    }
    return null;
  }

  /**
   * Shows Steam's sign-in above the launcher, then always restores the launcher. Home only.
   * While Steam's window is up the controller drives it (pass mode, Guide as the activation);
   * Guide cancels the sign-in, as does the 10 minute limit.
   */
  async connectSteam(): Promise<void> {
    const { steam } = this.d;
    let signedIn = false;
    await this.frame({
      flow: "signIn",
      pass: true,
      find: (c) => { steam.connect(); return this.findSteamWindow(30_000, c); },
      run: async (c) => {
        for (let t = 0; t < 600_000 && !signedIn && !c.canceled(); t += 2000) {
          signedIn = (await steam.state()).signedIn;
          if (!signedIn && !c.canceled()) await c.wait(2000);
        }
      },
    });
    if (signedIn) await steam.startHidden();
  }

  /**
   * Shows the Steam web sign-in window (opened by `openWindow`) above the launcher. Home only; a
   * second call while one is open returns false. The page needs no controller input (the QR code is
   * scanned with a phone), so InputPlumber stays in mode "all" and Guide or Back closes the window.
   * Resolves true when the window reports a finished sign-in.
   */
  async connectSteamLibrary(openWindow: () => Promise<{ windowId: number; done: Promise<boolean>; close(): void }>): Promise<boolean> {
    let win: { windowId: number; done: Promise<boolean>; close(): void } | null = null;
    let ok = false;
    try {
      await this.frame({
        flow: "webSignIn",
        pass: false,
        cancelOnBack: true,
        find: async () => { win = await openWindow(); return win.windowId; },
        onCancel: () => win?.close(),
        run: async () => { ok = (await win!.done) === true; },
      });
    } finally {
      // Never leave the window up (focusing it may have failed); close() is idempotent.
      (win as { close(): void } | null)?.close();
    }
    return ok;
  }

  /**
   * Opens Steam's own install dialog for `appId` (fallback after Install did not start a download),
   * framed like the Steam sign-in: pass mode, Guide cancels (also while its window is still being
   * looked for). Returns to the launcher when `started()` reports the download began (polled every
   * 2 s), after 3 minutes, or on Guide, and says which; "notShown" when it could not be shown at all.
   */
  async showSteamInstallDialog(appId: string, started: () => Promise<boolean>): Promise<DialogOutcome> {
    let outcome = "timeout" as DialogOutcome; // set inside run()
    const r = await this.frame({
      flow: "installDialog",
      pass: true,
      find: (c) => { this.d.steam.openInstallDialog(appId); return this.findSteamWindow(15_000, c); },
      run: async (c) => {
        for (let t = 0; t < 180_000 && !c.canceled(); t += 2000) {
          if (await started()) { outcome = "started"; return; }
          if (!c.canceled()) await c.wait(2000);
        }
      },
    });
    if (r === "unavailable" || r === "notShown") return "notShown";
    if (outcome === "started") return "started";
    return r === "canceled" ? "canceled" : "timeout";
  }
}

interface FrameControl { canceled: () => boolean; wait: (ms: number) => Promise<void> }
