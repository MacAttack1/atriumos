import type { Runner } from "../exec";
import type { ChangeEntry, OsVersion, UpdateState } from "../../shared/types";

/**
 * Backstop only. update-root enforces the real limits as root (status 30 s, check 2 min,
 * download 30 min, then exit 124); under pkexec this process can't signal the root child.
 */
const TIMEOUT_MS = 35 * 60_000;
const REPO = "MacAttack1/atriumos";
const OFFLINE = /dial tcp|no such host|connection refused|timeout/i;

export interface ParsedStatus { current: OsVersion | null; staged: OsVersion | null; cached: OsVersion | null }

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

function revisionOf(version: string | null): string | null {
  const tail = version?.slice(version.lastIndexOf(".") + 1) ?? "";
  // An all-digit YYYYMMDD tail (Fedora-style "45.20261216") is a date, not a sha.
  const looksLikeSha = /^[0-9a-f]{7,40}$/i.test(tail) && !/^(19|20)\d{6}$/.test(tail);
  return version?.includes(".") && looksLikeSha ? tail : null;
}

function osVersion(img: unknown): OsVersion | null {
  const o = obj(img);
  const digest = str(o?.imageDigest);
  if (!o || !digest) return null;
  const version = str(o.version);
  return { version, digest, timestamp: str(o.timestamp), revision: revisionOf(version) };
}

/** Reads `bootc status --json`. Anything unexpected (null booted, no image, bad JSON) gives nulls. */
export function parseBootcStatus(json: string): ParsedStatus {
  const none: ParsedStatus = { current: null, staged: null, cached: null };
  let root: unknown;
  try { root = JSON.parse(json); } catch { return none; }
  const st = obj(obj(root)?.status);
  const booted = obj(st?.booted);
  const staged = obj(st?.staged);
  return {
    current: osVersion(booted?.image),
    staged: osVersion(staged?.image),
    cached: osVersion(booted?.cachedUpdate),
  };
}

export function toUpdateState(p: ParsedStatus, now: number): UpdateState {
  if (!p.current) return { kind: "error", current: null, message: "Couldn't read the installed version" };
  if (p.staged && p.staged.digest !== p.current.digest) return { kind: "downloaded", current: p.current, next: p.staged };
  if (p.cached && p.cached.digest !== p.current.digest) return { kind: "available", current: p.current, next: p.cached };
  return { kind: "upToDate", current: p.current, checkedAt: now };
}

export class Updates {
  /** Last version we read, so busy/error states can still show it. */
  private lastCurrent: OsVersion | null = null;

  constructor(
    private run: Runner,
    private fetchJson: (url: string) => Promise<unknown>,
    private now: () => number,
  ) {}

  status(): Promise<UpdateState> { return this.exec("status"); }
  check(): Promise<UpdateState> { return this.exec("check"); }
  download(): Promise<UpdateState> { return this.exec("download"); }

  private async exec(verb: "status" | "check" | "download"): Promise<UpdateState> {
    let r: Awaited<ReturnType<Runner>>;
    try {
      r = await this.run("atrium-update", [verb], { timeoutMs: TIMEOUT_MS });
    } catch (e) {
      return { kind: "error", current: this.lastCurrent, message: e instanceof Error ? e.message : String(e) };
    }
    if (r.code === 3) return { kind: "busy", current: this.lastCurrent };
    if (r.code !== 0) {
      const lines = r.stderr.split("\n").map((l) => l.trim()).filter(Boolean);
      const message = OFFLINE.test(r.stderr) ? "Couldn't reach GitHub"
        : r.code === 124 ? "The update took too long and was stopped"
        : lines[lines.length - 1] ?? `Update failed (exit ${r.code})`;
      return { kind: "error", current: this.lastCurrent, message };
    }
    const parsed = parseBootcStatus(r.stdout);
    if (parsed.current) this.lastCurrent = parsed.current;
    return toUpdateState(parsed, this.now());
  }

  /** What changed between two commits, newest first. Any failure (offline, rate limit) gives []. */
  async changelog(fromSha: string, toSha: string): Promise<ChangeEntry[]> {
    try {
      const res = obj(await this.fetchJson(`https://api.github.com/repos/${REPO}/compare/${fromSha}...${toSha}`));
      const commits = res?.commits;
      if (!Array.isArray(commits)) return [];
      const out: ChangeEntry[] = [];
      for (const c of commits) {
        const o = obj(c); const cm = obj(o?.commit);
        const sha = str(o?.sha); const message = str(cm?.message);
        if (!sha || !message) continue;
        const title = message.split("\n")[0];
        if (title.startsWith("Merge pull request")) continue;
        out.push({ sha: sha.slice(0, 7), title, date: str(obj(cm?.author)?.date) ?? "" });
      }
      return out.reverse();
    } catch {
      return [];
    }
  }
}
