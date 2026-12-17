import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Runner } from "../exec";
import type { SystemStatus } from "../../shared/types";

const TIMEOUT = { timeoutMs: 3000 };
type Profile = NonNullable<SystemStatus["powerProfile"]>;
const PPD = ["org.freedesktop.UPower.PowerProfiles", "/org/freedesktop/UPower/PowerProfiles", "org.freedesktop.UPower.PowerProfiles"] as const;
const PROFILES: Profile[] = ["power-saver", "balanced", "performance"];

/** Split a terse nmcli line on the first unescaped colon; unescape `\:` and `\\`. */
function splitTerse(line: string): [string, string] | null {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") { i++; continue; }
    if (line[i] === ":") return [line.slice(0, i), unescape(line.slice(i + 1))];
  }
  return null;
}
const unescape = (s: string) => s.replace(/\\([:\\])/g, "$1");

export class SystemControls {
  constructor(private run: Runner, private sysRoot = "/sys") {}

  /** Runs a command; null on any failure (non-zero exit, timeout, throw). */
  private async out(cmd: string, args: string[]): Promise<string | null> {
    try {
      const r = await this.run(cmd, args, TIMEOUT);
      return r.code === 0 ? r.stdout : null;
    } catch {
      return null;
    }
  }

  private async battery(): Promise<{ percent: number | null; charging: boolean }> {
    const none = { percent: null, charging: false };
    try {
      const base = join(this.sysRoot, "class/power_supply");
      for (const name of (await readdir(base)).sort()) {
        const dir = join(base, name);
        const type = (await readFile(join(dir, "type"), "utf8").catch(() => "")).trim();
        if (type !== "Battery") continue;
        const raw = (await readFile(join(dir, "capacity"), "utf8").catch(() => "")).trim();
        const cap = /^\d+$/.test(raw) ? Number(raw) : NaN;
        const status = (await readFile(join(dir, "status"), "utf8").catch(() => "")).trim();
        const ok = Number.isFinite(cap) && cap >= 0 && cap <= 100;
        return { percent: ok ? cap : null, charging: status === "Charging" };
      }
    } catch { /* no power supply dir */ }
    return none;
  }

  private async wifi(): Promise<{ connected: boolean; ssid: string | null }> {
    const o = await this.out("nmcli", ["-t", "-f", "ACTIVE,SSID", "dev", "wifi"]);
    for (const line of (o ?? "").split("\n")) {
      const kv = splitTerse(line);
      if (kv && kv[0] === "yes") return { connected: true, ssid: kv[1] || null };
    }
    return { connected: false, ssid: null };
  }

  private async brightness(): Promise<number | null> {
    const o = await this.out("brightnessctl", ["-m"]);
    const m = /^[^,]*,[^,]*,[^,]*,(\d+)%/.exec((o ?? "").trim().split("\n")[0] ?? "");
    return m ? Number(m[1]) : null;
  }

  private async volume(): Promise<{ volume: number | null; muted: boolean }> {
    const o = await this.out("wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]);
    const m = /Volume:\s*(\d+(?:\.\d+)?)/.exec(o ?? "");
    if (!m) return { volume: null, muted: false };
    return { volume: Math.round(Number(m[1]) * 100), muted: /\[MUTED\]/.test(o!) };
  }

  private async bluetooth(): Promise<boolean | null> {
    const o = await this.out("bluetoothctl", ["show"]);
    const m = /Powered:\s*(yes|no)/.exec(o ?? "");
    return m ? m[1] === "yes" : null;
  }

  private async profile(): Promise<Profile | null> {
    const o = await this.out("busctl", ["get-property", ...PPD, "ActiveProfile"]);
    const m = /^s\s+"([^"]*)"/.exec((o ?? "").trim());
    return m && (PROFILES as string[]).includes(m[1]) ? (m[1] as Profile) : null;
  }

  async status(): Promise<SystemStatus> {
    const [bat, wifi, brightness, vol, bluetoothOn, powerProfile] = await Promise.all([
      this.battery(), this.wifi(), this.brightness(), this.volume(), this.bluetooth(), this.profile(),
    ]);
    return {
      batteryPercent: bat.percent, charging: bat.charging,
      wifiConnected: wifi.connected, wifiSsid: wifi.ssid,
      brightness, volume: vol.volume, muted: vol.muted, bluetoothOn, powerProfile,
    };
  }

  private async fire(cmd: string, args: string[]): Promise<void> {
    await this.out(cmd, args);
  }

  setBrightness(v: number) {
    const c = Math.min(100, Math.max(5, Math.round(v)));
    return this.fire("brightnessctl", ["set", `${c}%`]);
  }
  setVolume(v: number) {
    const c = Math.min(1, Math.max(0, v / 100));
    return this.fire("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", String(Math.round(c * 100) / 100)]);
  }
  /** The hardware volume buttons: 5% steps, never above 100%. */
  volumeKey(k: "up" | "down" | "mute") {
    if (k === "mute") return this.fire("wpctl", ["set-mute", "@DEFAULT_AUDIO_SINK@", "toggle"]);
    if (k === "up") return this.fire("wpctl", ["set-volume", "-l", "1.0", "@DEFAULT_AUDIO_SINK@", "5%+"]);
    return this.fire("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", "5%-"]);
  }
  setMuted(m: boolean) { return this.fire("wpctl", ["set-mute", "@DEFAULT_AUDIO_SINK@", m ? "1" : "0"]); }
  setWifi(on: boolean) { return this.fire("nmcli", ["radio", "wifi", on ? "on" : "off"]); }
  setBluetooth(on: boolean) { return this.fire("bluetoothctl", ["power", on ? "on" : "off"]); }
  setPowerProfile(p: Profile) { return this.fire("busctl", ["set-property", ...PPD, "ActiveProfile", "s", p]); }
  power(action: "sleep" | "restart" | "shutdown" | "desktop") {
    if (action === "desktop") return this.fire("atrium-session-select", ["desktop"]);
    const verb = { sleep: "suspend", restart: "reboot", shutdown: "poweroff" }[action];
    return this.fire("systemctl", [verb]);
  }
}
