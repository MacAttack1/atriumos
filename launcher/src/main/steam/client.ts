import { spawn } from "node:child_process";
import { promises as fsp } from "node:fs";
import { join } from "node:path";
import type { SteamState } from "../../shared/types";
import type { Runner } from "../exec";
import { parseVdf, vdfGet } from "./vdf";

export type SpawnDetached = (cmd: string, args: string[], env?: Record<string, string>) => void;

export const spawnDetached: SpawnDetached = (cmd, args, env) => {
  const child = spawn(cmd, args, {
    detached: true,
    stdio: "ignore",
    env: env ? { ...process.env, ...env } : process.env,
  });
  child.on("error", () => {});
  child.unref();
};

export interface SteamClientOptions {
  /** The Steam root, or a resolver called on every use (Steam may be installed after the launcher starts). */
  steamRoot: string | null | (() => string | null);
  run: Runner;
  spawnDetached: SpawnDetached;
  procRoot?: string;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  sleep?: (ms: number) => Promise<void>;
}

const KILL_GRACE_MS = 5000;

const defaultKill = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(pid, signal);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
  }
};

export class SteamClient {
  private readonly procRoot: string;
  private readonly kill: (pid: number, signal: NodeJS.Signals) => void;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: SteamClientOptions) {
    this.procRoot = opts.procRoot ?? "/proc";
    this.kill = opts.kill ?? defaultKill;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async state(): Promise<SteamState> {
    const [installed, signedIn, running] = await Promise.all([
      this.isInstalled(),
      this.isSignedIn(),
      this.isRunning(),
    ]);
    return { installed, signedIn, running };
  }

  /** Starts Steam without a window, only when it is installed, signed in and not already running. */
  async startHidden(): Promise<void> {
    const s = await this.state();
    if (!s.installed || !s.signedIn || s.running) return;
    this.opts.spawnDetached("steam", ["-silent"]);
  }

  /** Quits Steam, waits up to 30 s for it to exit, then starts it hidden again. */
  async restartHidden(): Promise<void> {
    // Never send -shutdown to a Steam that is not running: it would bootstrap a client that may show UI.
    if (await this.isRunning()) this.opts.spawnDetached("steam", ["-shutdown"]);
    for (let waited = 0; waited < 30000 && (await this.isRunning()); waited += 1000) {
      await this.sleep(1000);
    }
    await this.startHidden();
  }

  /** Brings forward Steam's own install dialog (fallback only, right after the user pressed Install). */
  openInstallDialog(appId: string): void {
    this.opts.spawnDetached("steam", ["steam://install/" + appId]);
  }

  /** Shows Steam's UI for the one-time sign-in the user starts. */
  connect(): void {
    this.opts.spawnDetached("steam", []);
  }

  launchArgs(appId: string): string[] {
    return ["-silent", "steam://rungameid/" + appId];
  }

  launch(appId: string): void {
    this.opts.spawnDetached("steam", this.launchArgs(appId));
  }

  async runningGamePids(appId: string): Promise<number[]> {
    const wanted = `SteamGameId=${appId}`;
    let entries: string[];
    try {
      entries = await fsp.readdir(this.procRoot);
    } catch {
      return [];
    }
    const pids: number[] = [];
    for (const name of entries) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const env = await fsp.readFile(join(this.procRoot, name, "environ"), "utf8");
        if (env.split("\0").includes(wanted)) pids.push(Number(name));
      } catch {
        // process gone or not readable
      }
    }
    return pids;
  }

  async closeGame(appId: string): Promise<void> {
    const pids = await this.runningGamePids(appId);
    if (pids.length === 0) return;
    for (const pid of pids) this.killQuietly(pid, "SIGTERM");
    await this.sleep(KILL_GRACE_MS);
    for (const pid of await this.runningGamePids(appId)) this.killQuietly(pid, "SIGKILL");
  }

  /** One pid that can't be signalled (EPERM) must not stop the others or the SIGKILL pass. */
  private killQuietly(pid: number, signal: NodeJS.Signals): void {
    try {
      this.kill(pid, signal);
    } catch (e) {
      console.error(`atrium: kill ${signal} ${pid} failed`, e);
    }
  }

  private async isInstalled(): Promise<boolean> {
    return (await this.opts.run("which", ["steam"])).code === 0;
  }

  private root(): string | null {
    const r = this.opts.steamRoot;
    return typeof r === "function" ? r() : r;
  }

  private async isSignedIn(): Promise<boolean> {
    const root = this.root();
    if (!root) return false;
    try {
      const text = await fsp.readFile(join(root, "config/loginusers.vdf"), "utf8");
      const users = vdfGet(parseVdf(text), "users");
      return typeof users === "object" && Object.keys(users).length > 0;
    } catch {
      return false;
    }
  }

  private async isRunning(): Promise<boolean> {
    let entries: string[];
    try {
      entries = await fsp.readdir(this.procRoot);
    } catch {
      return false;
    }
    for (const name of entries) {
      if (!/^\d+$/.test(name)) continue;
      try {
        if ((await fsp.readFile(join(this.procRoot, name, "comm"), "utf8")).trim() === "steam") return true;
      } catch {
        // skip
      }
    }
    return false;
  }
}
