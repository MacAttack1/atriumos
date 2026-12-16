import { describe, expect, it, vi } from "vitest";
import { Updates, parseBootcStatus, toUpdateState } from "../../src/main/updates/updates";
import type { Runner } from "../../src/main/exec";

const img = (version: string | null, digest: string, timestamp = "2026-12-16T10:00:00Z") =>
  ({ image: { image: "ghcr.io/macattack1/atriumos:latest", transport: "registry" }, version, timestamp, imageDigest: digest });
// Real shape: status.booted = { image: <ImageStatus>, cachedUpdate: <ImageStatus>|null }, status.staged likewise.
const status = (booted: unknown, staged: unknown = null) => JSON.stringify({ status: { booted, staged } });
const booted = (cached?: unknown) => ({ image: img("20261215.1111111", "sha256:aaa"), cachedUpdate: cached ?? null });
const slot = (i: unknown) => ({ image: i, cachedUpdate: null });

describe("parseBootcStatus", () => {
  it("reads the booted image only", () => {
    const p = parseBootcStatus(status(booted()));
    expect(p.current).toEqual({ version: "20261215.1111111", digest: "sha256:aaa", timestamp: "2026-12-16T10:00:00Z", revision: "1111111" });
    expect(p.staged).toBeNull();
    expect(p.cached).toBeNull();
  });
  it("reads booted plus cachedUpdate", () => {
    const p = parseBootcStatus(status(booted(img("20261216.84e5010", "sha256:bbb"))));
    expect(p.cached).toMatchObject({ digest: "sha256:bbb", revision: "84e5010" });
  });
  it("reads booted plus staged", () => {
    const p = parseBootcStatus(status(booted(), slot(img("20261216.84e5010", "sha256:ccc"))));
    expect(p.staged).toMatchObject({ digest: "sha256:ccc", revision: "84e5010" });
  });
  it("tolerates a null version", () => {
    const p = parseBootcStatus(status(slot(img(null, "sha256:aaa"))));
    expect(p.current).toEqual({ version: null, digest: "sha256:aaa", timestamp: "2026-12-16T10:00:00Z", revision: null });
  });
  it("parses the revision only when it looks like a hex sha", () => {
    expect(parseBootcStatus(status(slot(img("20261216.84e5010", "d")))).current?.revision).toBe("84e5010");
    expect(parseBootcStatus(status(slot(img("45.20261216", "d")))).current?.revision).toBeNull();
  });
  it("gives nulls for a missing booted, a missing image, and invalid JSON", () => {
    const nulls = { current: null, staged: null, cached: null };
    expect(parseBootcStatus(status(null))).toEqual(nulls);
    expect(parseBootcStatus(status({ image: null }))).toEqual(nulls);
    expect(parseBootcStatus("{}")).toEqual(nulls);
    expect(parseBootcStatus("not json")).toEqual(nulls);
  });
});

describe("toUpdateState", () => {
  const cur = { version: "20261215.1111111", digest: "sha256:aaa", timestamp: null, revision: "1111111" };
  const nxt = { version: "20261216.84e5010", digest: "sha256:bbb", timestamp: null, revision: "84e5010" };
  it("staged with a different digest is downloaded", () => {
    expect(toUpdateState({ current: cur, staged: nxt, cached: null }, 5)).toEqual({ kind: "downloaded", current: cur, next: nxt });
  });
  it("cached with a different digest is available", () => {
    expect(toUpdateState({ current: cur, staged: null, cached: nxt }, 5)).toEqual({ kind: "available", current: cur, next: nxt });
  });
  it("same digests (or nothing) is upToDate", () => {
    expect(toUpdateState({ current: cur, staged: { ...cur }, cached: { ...cur } }, 5)).toEqual({ kind: "upToDate", current: cur, checkedAt: 5 });
    expect(toUpdateState({ current: cur, staged: null, cached: null }, 7)).toEqual({ kind: "upToDate", current: cur, checkedAt: 7 });
  });
  it("staged wins over cached", () => {
    expect(toUpdateState({ current: cur, staged: nxt, cached: { ...nxt, digest: "sha256:ccc" } }, 1).kind).toBe("downloaded");
  });
  it("unreadable current is an error", () => {
    expect(toUpdateState({ current: null, staged: null, cached: null }, 1))
      .toEqual({ kind: "error", current: null, message: "Couldn't read the installed version" });
  });
});

function mk(result: { code: number; stdout?: string; stderr?: string }, fetchJson = vi.fn(async () => ({}))) {
  const run = vi.fn<Runner>(async () => ({ code: result.code, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }));
  return { run, fetchJson, u: new Updates(run, fetchJson, () => 42) };
}

describe("Updates", () => {
  it("runs atrium-update <verb> with a 35 minute backstop (update-root's own 30 min limit fires first) and parses the result", async () => {
    const m = mk({ code: 0, stdout: status(booted(img("20261216.84e5010", "sha256:bbb"))) });
    const s = await m.u.check();
    expect(m.run).toHaveBeenCalledWith("atrium-update", ["check"], { timeoutMs: 35 * 60_000 });
    expect(s.kind).toBe("available");
    await m.u.status(); await m.u.download();
    expect(m.run.mock.calls.map((c) => c[1][0])).toEqual(["check", "status", "download"]);
  });
  it("exit 3 is busy", async () => {
    const m = mk({ code: 3, stderr: "update already in progress\n" });
    expect(await m.u.download()).toEqual({ kind: "busy", current: null });
  });
  it("offline stderr is Couldn't reach GitHub", async () => {
    const m = mk({ code: 1, stderr: "x\nError: dial tcp: lookup ghcr.io: no such host\n" });
    expect(await m.u.check()).toEqual({ kind: "error", current: null, message: "Couldn't reach GitHub" });
  });
  it("other failures use the last stderr line; empty stderr gets a fallback", async () => {
    expect((await mk({ code: 1, stderr: "first\n  denied by policy  \n" }).u.check())).toMatchObject({ kind: "error", message: "denied by policy" });
    expect((await mk({ code: 124 }).u.check())).toMatchObject({ kind: "error" });
    expect(((await mk({ code: 1 }).u.check()) as { message: string }).message.length).toBeGreaterThan(0);
  });
  it("a runner that throws is an error, not a crash", async () => {
    const u = new Updates(async () => { throw new Error("boom"); }, async () => ({}), () => 1);
    expect(await u.status()).toMatchObject({ kind: "error", message: "boom" });
  });
});

describe("changelog", () => {
  const commit = (sha: string, message: string, date: string) => ({ sha, commit: { message, author: { date } } });
  it("maps commits newest first and drops merge commits", async () => {
    const fetchJson = vi.fn(async () => ({ commits: [
      commit("1111111aaaa", "first change\n\nbody", "2026-12-14T00:00:00Z"),
      commit("2222222bbbb", "Merge pull request #4 from x/y", "2026-12-15T00:00:00Z"),
      commit("3333333cccc", "third change", "2026-12-16T00:00:00Z"),
    ] }));
    const m = mk({ code: 0 }, fetchJson);
    expect(await m.u.changelog("aaa1111", "bbb2222")).toEqual([
      { sha: "3333333", title: "third change", date: "2026-12-16T00:00:00Z" },
      { sha: "1111111", title: "first change", date: "2026-12-14T00:00:00Z" },
    ]);
    expect(fetchJson).toHaveBeenCalledWith("https://api.github.com/repos/MacAttack1/atriumos/compare/aaa1111...bbb2222");
  });
  it("returns [] when fetchJson rejects or the shape is wrong", async () => {
    expect(await mk({ code: 0 }, vi.fn(async () => { throw new Error("rate limited"); })).u.changelog("a", "b")).toEqual([]);
    expect(await mk({ code: 0 }, vi.fn(async () => ({ nope: 1 }))).u.changelog("a", "b")).toEqual([]);
  });
});
