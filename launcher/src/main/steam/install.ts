import { join } from "node:path";
import type { InstallResult } from "../../shared/types";

export type { InstallResult };

/**
 * How Steam's install dialog ended: the download started, the user cancelled (Guide), it timed out,
 * or it could not be shown at all (not home, another Steam window framed, no window appeared).
 */
export type DialogOutcome = "started" | "cancelled" | "timeout" | "notShown";

export interface SteamInstallerDeps {
  /** Restarts Steam hidden (the controller waits until no game is running). */
  restartSteam(): Promise<void>;
  writeFile(path: string, text: string, mode: number): Promise<void>;
  readFile(path: string): Promise<string>;
  removeFile(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  /** Steam's own install dialog (fallback); `started` reports whether Steam has taken the manifest over. */
  showDialog(appId: string, started: () => Promise<boolean>): Promise<DialogOutcome>;
}

const BATCH_MS = 5000;
const POLL_MS = 2000;
const POLL_LIMIT_MS = 120000;

export function manifestText(appId: string, name: string): string {
  const safeName = name.replace(/["\\/\x00-\x1f]/g, "");
  const cleaned = name.replace(/[^A-Za-z0-9 _.-]/g, "").trim();
  const installdir = /[A-Za-z0-9]/.test(cleaned) ? cleaned : `app${appId}`;
  const row = (k: string, v: string) => `\t"${k}"\t\t"${v}"`;
  return [
    '"AppState"',
    "{",
    row("appid", appId),
    row("Universe", "1"),
    row("name", safeName),
    row("StateFlags", "1026"),
    row("installdir", installdir),
    row("LastUpdated", "0"),
    row("SizeOnDisk", "0"),
    row("BytesToDownload", "0"),
    row("BytesDownloaded", "0"),
    row("AutoUpdateBehavior", "0"),
    row("AllowOtherDownloadsWhileRunning", "0"),
    "}",
    "",
  ].join("\n");
}

export class SteamInstaller {
  private readonly inFlight = new Set<string>();
  private batch: Promise<void> | null = null;

  constructor(private readonly d: SteamInstallerDeps) {}

  async install(appId: string, name: string, libraryDir: string): Promise<InstallResult> {
    if (!/^\d+$/.test(appId)) throw new Error(`invalid Steam app id: ${JSON.stringify(appId)}`);
    const path = join(libraryDir, "steamapps", `appmanifest_${appId}.acf`);
    const key = `${libraryDir}\0${appId}`;
    if (this.inFlight.has(key)) return "alreadyQueued";
    this.inFlight.add(key);
    try {
      if (await this.d.exists(path)) return "alreadyQueued";
      const text = manifestText(appId, name);
      await this.d.writeFile(path, text, 0o644);
      // Ruling R5: Steam has adopted the manifest once the file differs from what we wrote (new
      // StateFlags, LastUpdated, sizes...). A game queued behind another download has no bytes yet,
      // so bytes alone would open Steam's dialog for nothing.
      const adopted = async () => {
        try { return (await this.d.readFile(path)) !== text; } catch { return false; }
      };
      let outcome: DialogOutcome;
      try {
        await this.restartOnce();
        for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_MS) {
          if (await adopted()) return "queued";
          await this.d.sleep(POLL_MS);
        }
        if (await adopted()) return "queued";
        outcome = await this.d.showDialog(appId, adopted);
      } catch (e) {
        await this.removeIfUntouched(path, text);
        throw e;
      }
      if (outcome === "started") return "dialog";
      if (await adopted()) return "queued";
      // Nothing started: a manifest left behind would show 0 MB in Downloads forever and make every
      // later Install answer alreadyQueued.
      await this.removeIfUntouched(path, text);
      return "notStarted";
    } finally {
      this.inFlight.delete(key);
    }
  }

  /** Deletes the manifest only while it is still exactly what we wrote (Steam has not touched it). */
  private async removeIfUntouched(path: string, text: string): Promise<void> {
    try {
      if ((await this.d.readFile(path)) === text) await this.d.removeFile(path);
    } catch (e) {
      console.error(`atrium: could not remove the unused manifest ${path}`, e);
    }
  }

  /** Installs requested within 5 s of the first one share a single Steam restart. */
  private restartOnce(): Promise<void> {
    if (!this.batch) {
      this.batch = (async () => {
        try {
          await this.d.sleep(BATCH_MS);
        } catch (e) {
          this.batch = null; // a failed wait must not poison later installs
          throw e;
        }
        this.batch = null; // later installs start their own batch
        await this.d.restartSteam();
      })();
    }
    return this.batch;
  }
}
