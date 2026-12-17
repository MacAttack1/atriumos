import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SteamClient } from "../../../src/main/steam/client";
import type { Runner } from "../../../src/main/exec";

let tmp: string, proc: string, root: string;
const SIGNED_IN = '"users"\n{\n\t"76561198000000000"\n\t{\n\t\t"AccountName"\t"x"\n\t}\n}\n';

function addProc(pid: number, comm: string, env?: string | null) {
  const d = join(proc, String(pid));
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "comm"), comm + "\n");
  if (env === null) mkdirSync(join(d, "environ")); // reading a directory fails -> unreadable
  else if (env !== undefined) writeFileSync(join(d, "environ"), env);
}
const runOk: Runner = async () => ({ code: 0, stdout: "/usr/bin/steam\n", stderr: "" });
const runNo: Runner = async () => ({ code: 1, stdout: "", stderr: "" });

function make(opts: { run?: Runner; steamRoot?: string | null; kill?: (p: number, s: NodeJS.Signals) => void } = {}) {
  const spawned: { cmd: string; args: string[] }[] = [];
  const sleeps: number[] = [];
  const client = new SteamClient({
    steamRoot: opts.steamRoot === undefined ? root : opts.steamRoot,
    run: opts.run ?? runOk,
    spawnDetached: (cmd, args) => { spawned.push({ cmd, args }); },
    procRoot: proc,
    kill: opts.kill,
    sleep: async (ms) => { sleeps.push(ms); },
  });
  return { client, spawned, sleeps };
}
function signIn() {
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config/loginusers.vdf"), SIGNED_IN);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "client-"));
  proc = join(tmp, "proc");
  root = join(tmp, "steam");
  mkdirSync(proc);
  mkdirSync(root);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("SteamClient", () => {
  it("launchArgs", () => {
    expect(make().client.launchArgs("620")).toEqual(["-silent", "steam://rungameid/620"]);
  });

  it("startHidden does not spawn when not signed in", async () => {
    const { client, spawned } = make();
    await client.startHidden();
    expect(spawned).toEqual([]);
  });

  it("startHidden does not spawn when already running", async () => {
    signIn();
    addProc(10, "steam");
    const { client, spawned } = make();
    await client.startHidden();
    expect(spawned).toEqual([]);
  });

  it("startHidden spawns steam -silent when installed, signed in, not running", async () => {
    signIn();
    addProc(10, "bash");
    const { client, spawned } = make();
    await client.startHidden();
    expect(spawned).toEqual([{ cmd: "steam", args: ["-silent"] }]);
  });

  it("startHidden does not spawn when steam is not installed", async () => {
    signIn();
    const { client, spawned } = make({ run: runNo });
    await client.startHidden();
    expect(spawned).toEqual([]);
  });

  it("connect spawns visible steam; launch spawns with launchArgs", () => {
    const { client, spawned } = make();
    client.connect();
    client.launch("620");
    expect(spawned).toEqual([
      { cmd: "steam", args: [] },
      { cmd: "steam", args: ["-silent", "steam://rungameid/620"] },
    ]);
  });

  it("state reports installed:false when which exits 1", async () => {
    const { client } = make({ run: runNo });
    expect(await client.state()).toEqual({ installed: false, signedIn: false, running: false });
  });

  it("state: signed in and running; null root means not signed in but still installed", async () => {
    signIn();
    addProc(5, "steam");
    expect(await make().client.state()).toEqual({ installed: true, signedIn: true, running: true });
    expect(await make({ steamRoot: null }).client.state()).toEqual({ installed: true, signedIn: false, running: true });
  });

  it("signedIn is false for missing, corrupt or empty loginusers.vdf", async () => {
    expect((await make().client.state()).signedIn).toBe(false);
    mkdirSync(join(root, "config"));
    writeFileSync(join(root, "config/loginusers.vdf"), '"users" {');
    expect((await make().client.state()).signedIn).toBe(false);
    writeFileSync(join(root, "config/loginusers.vdf"), '"users"\n{\n}\n');
    expect((await make().client.state()).signedIn).toBe(false);
  });

  it("runningGamePids finds exact matches and skips unreadable environ", async () => {
    addProc(100, "game", "HOME=/x\0SteamGameId=620\0A=b\0");
    addProc(101, "game", "SteamGameId=620");
    addProc(102, "game", "SteamGameId=6200\0");
    addProc(103, "game", null);
    addProc(104, "game");
    mkdirSync(join(proc, "self-ish"));
    const { client } = make();
    expect((await client.runningGamePids("620")).sort()).toEqual([100, 101]);
  });

  it("closeGame sends SIGTERM, waits 5000 ms, SIGKILLs survivors only", async () => {
    addProc(100, "game", "SteamGameId=620\0");
    addProc(101, "game", "SteamGameId=620\0");
    const calls: [number, string][] = [];
    const { client, sleeps } = make({
      kill: (pid, sig) => {
        calls.push([pid, sig]);
        if (sig === "SIGTERM" && pid === 100) rmSync(join(proc, "100"), { recursive: true });
      },
    });
    await client.closeGame("620");
    expect(sleeps).toEqual([5000]);
    expect(calls.filter(([, s]) => s === "SIGTERM").map(([p]) => p).sort()).toEqual([100, 101]);
    expect(calls.filter(([, s]) => s === "SIGKILL")).toEqual([[101, "SIGKILL"]]);
  });

  it("closeGame keeps going when one kill fails (EPERM): every pid still gets SIGTERM and SIGKILL", async () => {
    addProc(100, "game", "SteamGameId=620\0");
    addProc(101, "game", "SteamGameId=620\0");
    const calls: [number, string][] = [];
    const { client, sleeps } = make({
      kill: (pid, sig) => {
        calls.push([pid, sig]);
        if (pid === 100) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      },
    });
    await expect(client.closeGame("620")).resolves.toBeUndefined();
    expect(sleeps).toEqual([5000]);
    expect(calls.filter(([, s]) => s === "SIGTERM").map(([p]) => p).sort()).toEqual([100, 101]);
    expect(calls.filter(([, s]) => s === "SIGKILL").map(([p]) => p).sort()).toEqual([100, 101]);
  });

  it("closeGame does nothing when no game is running", async () => {
    const calls: unknown[] = [];
    const { client, sleeps } = make({ kill: (p, s) => calls.push([p, s]) });
    await client.closeGame("620");
    expect(calls).toEqual([]);
    expect(sleeps).toEqual([]);
  });
});

describe("SteamClient restart and install dialog", () => {
  it("restartHidden shuts Steam down, waits, and starts it hidden", async () => {
    signIn();
    addProc(1, "steam");
    const spawned: { cmd: string; args: string[] }[] = [];
    const sleeps: number[] = [];
    const client = new SteamClient({
      steamRoot: root,
      run: runOk,
      spawnDetached: (cmd, args) => {
        spawned.push({ cmd, args });
        // Steam exits two polls after the shutdown request
      },
      procRoot: proc,
      sleep: async (ms) => {
        sleeps.push(ms);
        if (sleeps.length === 2) rmSync(join(proc, "1"), { recursive: true });
      },
    });
    await client.restartHidden();
    expect(spawned).toEqual([
      { cmd: "steam", args: ["-shutdown"] },
      { cmd: "steam", args: ["-silent"] },
    ]);
    expect(sleeps).toEqual([1000, 1000]);
  });

  it("restartHidden gives up waiting after 30 s", async () => {
    signIn();
    addProc(1, "steam");
    const { client, spawned, sleeps } = make();
    await client.restartHidden();
    expect(sleeps.length).toBe(30);
    expect(spawned).toEqual([{ cmd: "steam", args: ["-shutdown"] }]);
  });

  it("openInstallDialog opens steam://install/<id>", () => {
    const { client, spawned } = make();
    client.openInstallDialog("620");
    expect(spawned).toEqual([{ cmd: "steam", args: ["steam://install/620"] }]);
  });

  it("restartHidden does not send -shutdown when Steam is not running", async () => {
    signIn();
    const { client, spawned, sleeps } = make();
    await client.restartHidden();
    expect(spawned).toEqual([{ cmd: "steam", args: ["-silent"] }]);
    expect(sleeps).toEqual([]);
  });
});
