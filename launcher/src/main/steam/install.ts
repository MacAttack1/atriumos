import { join } from "node:path";
import type { InstallResult } from "../../shared/types";
import type { SteamClient } from "./client";

export type { InstallResult };

export interface SteamInstallerDeps {
  client: SteamClient;
  writeFile(path: string, text: string, mode: number): Promise<void>;
  exists(path: string): Promise<boolean>;
  progress(appId: string): Promise<{ started: boolean } | null>;
  sleep(ms: number): Promise<void>;
  showDialog(appId: string): Promise<void>;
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
      await this.d.writeFile(path, manifestText(appId, name), 0o644);
      await this.restartOnce();
      for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_MS) {
        if ((await this.d.progress(appId))?.started) return "queued";
        await this.d.sleep(POLL_MS);
      }
      if ((await this.d.progress(appId))?.started) return "queued";
      await this.d.showDialog(appId);
      return "dialog";
    } finally {
      this.inFlight.delete(key);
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
        await this.d.client.restartHidden();
      })();
    }
    return this.batch;
  }
}
