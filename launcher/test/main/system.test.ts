import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SystemControls } from "../../src/main/system/system";
import type { Runner } from "../../src/main/exec";

type Call = { cmd: string; args: string[]; timeoutMs?: number };
function fake(responses: Record<string, { code: number; stdout: string }> = {}) {
  const calls: Call[] = [];
  const run: Runner = async (cmd, args, opts) => {
    calls.push({ cmd, args, timeoutMs: opts?.timeoutMs });
    const key = [cmd, ...args].join(" ");
    const r = Object.entries(responses).find(([k]) => key.startsWith(k))?.[1];
    return { code: r?.code ?? 0, stdout: r?.stdout ?? "", stderr: "" };
  };
  return { run, calls };
}

const GOOD = {
  "nmcli": { code: 0, stdout: "no:Other\nyes:Home Net\n" },
  "brightnessctl": { code: 0, stdout: "amdgpu_bl0,backlight,1203,47%,2560\n" },
  "wpctl get-volume": { code: 0, stdout: "Volume: 0.45\n" },
  "bluetoothctl show": { code: 0, stdout: "Controller AA:BB\n\tPowered: yes\n" },
  "busctl get-property": { code: 0, stdout: 's "balanced"\n' },
};

let root: string;
function supply(name: string, files: Record<string, string>) {
  const d = join(root, "class/power_supply", name);
  mkdirSync(d, { recursive: true });
  for (const [k, v] of Object.entries(files)) writeFileSync(join(d, k), v);
}
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "sys-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("SystemControls.status", () => {
  it("parses every source", async () => {
    supply("AC", { type: "Mains\n" });
    supply("BAT0", { type: "Battery\n", capacity: "83\n", status: "Charging\n" });
    const { run, calls } = fake(GOOD);
    const s = await new SystemControls(run, root).status();
    expect(s).toEqual({
      batteryPercent: 83, charging: true, wifiConnected: true, wifiSsid: "Home Net",
      brightness: 47, volume: 45, muted: false, bluetoothOn: true, powerProfile: "balanced",
    });
    expect(calls.every((c) => c.timeoutMs === 3000)).toBe(true);
    expect(calls.find((c) => c.cmd === "nmcli")!.args).toEqual(["-t", "-f", "ACTIVE,SSID", "dev", "wifi"]);
    expect(calls.find((c) => c.cmd === "brightnessctl")!.args).toEqual(["-m"]);
  });

  it("reads profile via busctl", async () => {
    const { run, calls } = fake({ ...GOOD, "busctl get-property": { code: 0, stdout: 's "power-saver"\n' } });
    expect((await new SystemControls(run, root).status()).powerProfile).toBe("power-saver");
    expect(calls.find((c) => c.cmd === "busctl")!.args).toEqual(["get-property", "org.freedesktop.UPower.PowerProfiles", "/org/freedesktop/UPower/PowerProfiles", "org.freedesktop.UPower.PowerProfiles", "ActiveProfile"]);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["non-numeric", "n/a\n"],
  ])("battery capacity %s gives null percent, charging kept", async (_n, cap) => {
    supply("BAT0", { type: "Battery\n", status: "Charging\n", ...(cap === undefined ? {} : { capacity: cap }) });
    const { run } = fake(GOOD);
    const s = await new SystemControls(run, root).status();
    expect(s.batteryPercent).toBeNull();
    expect(s.charging).toBe(true);
  });

  it("unreadable capacity (a directory) gives null percent", async () => {
    supply("BAT0", { type: "Battery\n", status: "Discharging\n" });
    mkdirSync(join(root, "class/power_supply/BAT0/capacity"));
    const { run } = fake(GOOD);
    expect((await new SystemControls(run, root).status()).batteryPercent).toBeNull();
  });

  it("detects muted volume and non-charging battery", async () => {
    supply("BAT0", { type: "Battery\n", capacity: "20\n", status: "Discharging\n" });
    const { run } = fake({ ...GOOD, "wpctl get-volume": { code: 0, stdout: "Volume: 0.30 [MUTED]\n" } });
    const s = await new SystemControls(run, root).status();
    expect(s.volume).toBe(30);
    expect(s.muted).toBe(true);
    expect(s.charging).toBe(false);
    expect(s.batteryPercent).toBe(20);
  });

  it("unescapes colons in SSIDs", async () => {
    const { run } = fake({ ...GOOD, nmcli: { code: 0, stdout: "yes:a\\:b\\\\c\n" } });
    expect((await new SystemControls(run, root).status()).wifiSsid).toBe("a:b\\c");
  });

  it("no active wifi and bluetooth off", async () => {
    const { run } = fake({ ...GOOD, nmcli: { code: 0, stdout: "no:Home\n" }, "bluetoothctl show": { code: 0, stdout: "\tPowered: no\n" } });
    const s = await new SystemControls(run, root).status();
    expect(s.wifiConnected).toBe(false);
    expect(s.wifiSsid).toBeNull();
    expect(s.bluetoothOn).toBe(false);
  });

  it("brightnessctl missing gives null brightness, others intact", async () => {
    const { run } = fake({ ...GOOD, brightnessctl: { code: 127, stdout: "" } });
    const s = await new SystemControls(run, root).status();
    expect(s.brightness).toBeNull();
    expect(s.volume).toBe(45);
    expect(s.powerProfile).toBe("balanced");
  });

  it("everything failing yields nulls/false without throwing", async () => {
    const run: Runner = async () => ({ code: 124, stdout: "", stderr: "" });
    const s = await new SystemControls(run, join(root, "nope")).status();
    expect(s).toEqual({
      batteryPercent: null, charging: false, wifiConnected: false, wifiSsid: null,
      brightness: null, volume: null, muted: false, bluetoothOn: null, powerProfile: null,
    });
  });

  it("a throwing runner is contained", async () => {
    const run: Runner = async () => { throw new Error("boom"); };
    const s = await new SystemControls(run, root).status();
    expect(s.volume).toBeNull();
  });

  it("garbage output gives null", async () => {
    const { run } = fake({ ...GOOD, brightnessctl: { code: 0, stdout: "junk" }, "wpctl get-volume": { code: 0, stdout: "nope" }, "busctl get-property": { code: 0, stdout: 's "turbo"\n' }, "bluetoothctl show": { code: 0, stdout: "No default controller available\n" } });
    const s = await new SystemControls(run, root).status();
    expect(s.brightness).toBeNull();
    expect(s.volume).toBeNull();
    expect(s.powerProfile).toBeNull();
    expect(s.bluetoothOn).toBeNull();
  });
});

describe("SystemControls setters", () => {
  const sent = async (f: (c: SystemControls) => Promise<void>) => {
    const { run, calls } = fake();
    await f(new SystemControls(run, root));
    return calls.map((c) => [c.cmd, ...c.args]);
  };
  it("setBrightness clamps to 5..100", async () => {
    expect(await sent((c) => c.setBrightness(1))).toEqual([["brightnessctl", "set", "5%"]]);
    expect(await sent((c) => c.setBrightness(500))).toEqual([["brightnessctl", "set", "100%"]]);
    expect(await sent((c) => c.setBrightness(60))).toEqual([["brightnessctl", "set", "60%"]]);
  });
  it("volumeKey steps 5% up to a 100% cap, down, and toggles mute", async () => {
    expect(await sent((c) => c.volumeKey("up"))).toEqual([["wpctl", "set-volume", "-l", "1.0", "@DEFAULT_AUDIO_SINK@", "5%+"]]);
    expect(await sent((c) => c.volumeKey("down"))).toEqual([["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "5%-"]]);
    expect(await sent((c) => c.volumeKey("mute"))).toEqual([["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", "toggle"]]);
  });
  it("setVolume takes 0..100 and clamps to 0..1", async () => {
    expect(await sent((c) => c.setVolume(150))).toEqual([["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "1"]]);
    expect(await sent((c) => c.setVolume(-5))).toEqual([["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "0"]]);
    expect(await sent((c) => c.setVolume(45))).toEqual([["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "0.45"]]);
  });
  it("mute, wifi, bluetooth, profile", async () => {
    expect(await sent((c) => c.setMuted(true))).toEqual([["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", "1"]]);
    expect(await sent((c) => c.setMuted(false))).toEqual([["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", "0"]]);
    expect(await sent((c) => c.setWifi(true))).toEqual([["nmcli", "radio", "wifi", "on"]]);
    expect(await sent((c) => c.setWifi(false))).toEqual([["nmcli", "radio", "wifi", "off"]]);
    expect(await sent((c) => c.setBluetooth(true))).toEqual([["bluetoothctl", "power", "on"]]);
    expect(await sent((c) => c.setBluetooth(false))).toEqual([["bluetoothctl", "power", "off"]]);
    expect(await sent((c) => c.setPowerProfile("performance"))).toEqual([["busctl", "set-property", "org.freedesktop.UPower.PowerProfiles", "/org/freedesktop/UPower/PowerProfiles", "org.freedesktop.UPower.PowerProfiles", "ActiveProfile", "s", "performance"]]);
  });
  it("power actions", async () => {
    expect(await sent((c) => c.power("sleep"))).toEqual([["systemctl", "suspend"]]);
    expect(await sent((c) => c.power("restart"))).toEqual([["systemctl", "reboot"]]);
    expect(await sent((c) => c.power("shutdown"))).toEqual([["systemctl", "poweroff"]]);
    expect(await sent((c) => c.power("desktop"))).toEqual([["atrium-session-select", "desktop"]]);
  });
  it("setters never throw when the runner does", async () => {
    const run: Runner = async () => { throw new Error("x"); };
    await expect(new SystemControls(run, root).setBrightness(50)).resolves.toBeUndefined();
  });
});
