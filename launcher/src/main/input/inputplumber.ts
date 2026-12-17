import type { InputAction } from "../../shared/types";
import { withTimeout } from "../timeout";

const SERVICE = "org.shadowblip.InputPlumber";
const ROOT = "/org/shadowblip/InputPlumber";
const COMPOSITE_IFACE = "org.shadowblip.Input.CompositeDevice";
const DBUS_DEVICE_IFACE = "org.shadowblip.Input.DBusDevice";
const PROPS_IFACE = "org.freedesktop.DBus.Properties";
const MANAGER_PATH = "/org/shadowblip/InputPlumber/Manager";
const MANAGER_IFACE = "org.shadowblip.InputManager";
const GUIDE = "Gamepad:Button:Guide";
const CHORD_WINDOW_MS = 150;

const MAP: Record<string, InputAction> = {
  ui_up: "up", ui_down: "down", ui_left: "left", ui_right: "right",
  ui_accept: "accept", ui_back: "back", ui_guide: "home",
  ui_quick: "quick", ui_quick2: "quick", ui_l1: "tabPrev", ui_r1: "tabNext",
  ui_action: "action", ui_context: "context",
};

export type VolumeKey = "up" | "down" | "mute";
const VOLUME: Record<string, VolumeKey> = { ui_volume_up: "up", ui_volume_down: "down", ui_volume_mute: "mute" };

/**
 * Loaded on every composite device. The Deck's volume buttons arrive as keyboard keys; this sends
 * them to the launcher over D-Bus in every intercept mode, so they work in games too. Events not
 * listed here pass through unchanged.
 */
export const VOLUME_PROFILE = `version: 1
kind: DeviceProfile
name: AtriumOS
description: Volume keys go to the AtriumOS launcher
mapping:
  - name: Volume Up
    source_event:
      keyboard: KeyVolumeUp
    target_events:
      - dbus: ui_volume_up
  - name: Volume Down
    source_event:
      keyboard: KeyVolumeDown
    target_events:
      - dbus: ui_volume_down
  - name: Mute
    source_event:
      keyboard: KeyMute
    target_events:
      - dbus: ui_volume_mute
`;

/** Press-only mapping of an InputPlumber UI event to a launcher action. */
export function mapEvent(event: string, value: number): InputAction | null {
  if (value !== 1) return null;
  return MAP[event] ?? null;
}

/** The subset of dbus-next's MessageBus that InputPlumber uses. */
export interface BusLike {
  getProxyObject(service: string, path: string): Promise<ProxyLike>;
  /** dbus-next re-emits connection errors; with no listener they would crash the main process. */
  on?(event: "error", cb: (e: unknown) => void): unknown;
}
export interface ProxyLike {
  nodes: string[];
  getInterface(name: string): unknown;
}
interface PropsIface {
  Get(iface: string, prop: string): Promise<{ value: unknown }>;
  Set(iface: string, prop: string, value: unknown): Promise<void>;
}
interface CompositeIface {
  LoadProfileFromYaml(yaml: string): Promise<void>;
  SetInterceptActivation(triggers: string[], target: string): Promise<void>;
}
interface EventIface {
  on(signal: "InputEvent", cb: (event: string, value: number) => void): void;
  off?(signal: "InputEvent", cb: (event: string, value: number) => void): void;
  removeListener?(signal: "InputEvent", cb: (event: string, value: number) => void): void;
}

/** dbus-next Variant, loaded lazily so tests with fake buses need no real D-Bus. */
async function u32Variant(n: number): Promise<unknown> {
  const { Variant } = await import("dbus-next");
  return new Variant("u", n);
}

async function boolVariant(b: boolean): Promise<unknown> {
  const { Variant } = await import("dbus-next");
  return new Variant("b", b);
}

const DBUS_SERVICE = "org.freedesktop.DBus";
const DBUS_PATH = "/org/freedesktop/DBus";
const RESCAN_MS = 5000;
/** Every D-Bus call to InputPlumber gives up after this long: a hung service must not block input forever. */
export const DBUS_TIMEOUT_MS = 5000;

interface OwnerIface {
  on(signal: "NameOwnerChanged", cb: (name: string, oldOwner: string, newOwner: string) => void): void;
  off?(signal: "NameOwnerChanged", cb: (name: string, oldOwner: string, newOwner: string) => void): void;
  removeListener?(signal: "NameOwnerChanged", cb: (name: string, oldOwner: string, newOwner: string) => void): void;
}

export interface InputPlumberOptions {
  /** How often composite devices are re-discovered (late pads, re-enumeration after resume). */
  rescanMs?: number;
}

/**
 * InputPlumber's composite devices, watched for the life of the launcher. New devices start in
 * InterceptMode None and, once in ALL, send events only to their D-Bus target, so every device the
 * launcher puts in a mode must also be one whose target it listens to. Devices are re-discovered
 * every few seconds and whenever InputPlumber (re)starts; new ones are subscribed and get the
 * current mode. All D-Bus work runs one step at a time.
 */
export class InputPlumber {
  private connected = false;
  private mode: "all" | "pass" | null = null;
  /** Watched device path -> detachers of its target subscriptions. */
  private readonly watched = new Map<string, Array<() => void>>();
  private handle: ((event: string, value: number) => void) | null = null;
  private queue: Promise<void> = Promise.resolve();
  private rescanQueued = false;
  private readonly rescanMs: number;

  constructor(private readonly bus: BusLike, opts: InputPlumberOptions = {}) {
    this.rescanMs = opts.rescanMs ?? RESCAN_MS;
  }

  private call<T>(p: Promise<T>, what: string): Promise<T> {
    return withTimeout(p, DBUS_TIMEOUT_MS, `InputPlumber ${what}`);
  }

  private proxy(service: string, path: string): Promise<ProxyLike> {
    return this.call(this.bus.getProxyObject(service, path), `introspect ${path}`);
  }

  /** Runs D-Bus steps one at a time, so a mode change never interleaves with a rescan. */
  private serial(fn: () => Promise<void>): Promise<void> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  async connect(): Promise<boolean> {
    try {
      await this.proxy(SERVICE, ROOT);
      this.connected = true;
    } catch {
      this.connected = false;
    }
    return this.connected;
  }

  /** CompositeDevice paths, or null when InputPlumber could not be asked. */
  private async listDevices(): Promise<string[] | null> {
    try {
      const root = await this.proxy(SERVICE, ROOT);
      return root.nodes.filter((p) => /\/CompositeDevice\d+$/.test(p));
    } catch {
      return null;
    }
  }

  async devices(): Promise<string[]> {
    return (await this.listDevices()) ?? [];
  }

  /** Sets the intercept mode on every watched device, and remembers it for devices found later. */
  setMode(mode: "all" | "pass"): Promise<void> {
    this.mode = mode;
    return this.serial(async () => {
      for (const path of [...this.watched.keys()]) await this.applyMode(path, mode);
    });
  }

  private async applyMode(path: string, mode: "all" | "pass"): Promise<void> {
    try {
      const obj = await this.proxy(SERVICE, path);
      if (mode === "pass") {
        const dev = obj.getInterface(COMPOSITE_IFACE) as CompositeIface;
        await this.call(dev.SetInterceptActivation([GUIDE], GUIDE), "SetInterceptActivation");
      }
      const props = obj.getInterface(PROPS_IFACE) as PropsIface;
      await this.call(props.Set(COMPOSITE_IFACE, "InterceptMode", await u32Variant(mode === "pass" ? 1 : 2)), "Set InterceptMode");
    } catch (e) {
      // One broken device must not stop the others.
      console.error(`atrium: InputPlumber setMode ${mode} on ${path} failed`, e);
    }
  }

  /**
   * Asks InputPlumber to take over every device it has a profile for. Some profiles (the Steam
   * Deck's among them) ship with auto_manage off, so without this no composite device appears and
   * the launcher gets no input. The setting lives only as long as the InputPlumber process.
   */
  private async manageAll(): Promise<void> {
    try {
      const mgr = await this.proxy(SERVICE, MANAGER_PATH);
      const props = mgr.getInterface(PROPS_IFACE) as PropsIface;
      await this.call(props.Set(MANAGER_IFACE, "ManageAllDevices", await boolVariant(true)), "Set ManageAllDevices");
    } catch (e) {
      console.error("atrium: InputPlumber ManageAllDevices failed", e);
    }
  }

  private async loadProfile(path: string): Promise<void> {
    try {
      const obj = await this.proxy(SERVICE, path);
      const dev = obj.getInterface(COMPOSITE_IFACE) as CompositeIface;
      await this.call(dev.LoadProfileFromYaml(VOLUME_PROFILE), "LoadProfileFromYaml");
    } catch (e) {
      console.error(`atrium: InputPlumber profile on ${path} failed`, e);
    }
  }

  /** Subscribes to a device's D-Bus targets; null when none could be subscribed (retried next scan). */
  private async subscribe(path: string, handle: (event: string, value: number) => void): Promise<Array<() => void> | null> {
    const detach: Array<() => void> = [];
    try {
      const obj = await this.proxy(SERVICE, path);
      const props = obj.getInterface(PROPS_IFACE) as PropsIface;
      const targets = (await this.call(props.Get(COMPOSITE_IFACE, "DBusDevices"), "Get DBusDevices")).value as string[];
      for (const t of targets) {
        try {
          const tobj = await this.proxy(SERVICE, t);
          const iface = tobj.getInterface(DBUS_DEVICE_IFACE) as EventIface;
          iface.on("InputEvent", handle);
          detach.push(() => (iface.off ?? iface.removeListener)?.call(iface, "InputEvent", handle));
        } catch { /* skip this target */ }
      }
    } catch (e) {
      console.error(`atrium: InputPlumber subscribe ${path} failed`, e);
    }
    return detach.length > 0 ? detach : null;
  }

  private detachAll(): void {
    for (const d of this.watched.values()) for (const x of d) x();
    this.watched.clear();
  }

  /** Finds new and removed devices: new ones are subscribed and get the current mode. */
  private rescan(): Promise<void> {
    if (this.rescanQueued) return this.queue;
    this.rescanQueued = true;
    return this.serial(async () => {
      this.rescanQueued = false;
      const handle = this.handle;
      if (!handle) return;
      const now = await this.listDevices();
      if (now === null) return; // unknown: keep what we have
      for (const [path, d] of [...this.watched]) {
        if (!now.includes(path)) { for (const x of d) x(); this.watched.delete(path); }
      }
      for (const path of now) {
        if (this.watched.has(path)) continue;
        const d = await this.subscribe(path, handle);
        if (!d) continue;
        this.watched.set(path, d);
        await this.loadProfile(path);
        if (this.mode) await this.applyMode(path, this.mode);
      }
    });
  }

  /** Subscribes to every device's D-Bus targets, now and as devices come and go. Call after connect(). */
  async onAction(cb: (a: InputAction) => void, onVolume?: (k: VolumeKey) => void): Promise<() => void> {
    let chord: ReturnType<typeof setTimeout> | null = null;
    const emit = (a: InputAction) => cb(a);

    let active = true;
    const handle = (event: string, value: number) => {
      if (!active) return;
      const vol = VOLUME[event];
      if (vol) {
        if (value === 1) onVolume?.(vol);
        return;
      }
      const action = mapEvent(event, value);
      if (!action) return;
      if (action === "home") {
        if (chord) clearTimeout(chord);
        chord = setTimeout(() => { chord = null; emit("home"); }, CHORD_WINDOW_MS);
        return;
      }
      if (action === "accept" && chord) {
        clearTimeout(chord);
        chord = null;
        emit("quick");
        return;
      }
      emit(action);
    };
    this.handle = handle;

    // InputPlumber (re)started: its devices are new objects in mode None. Start over.
    let ownerOff: (() => void) | null = null;
    try {
      const dbus = await this.proxy(DBUS_SERVICE, DBUS_PATH);
      const iface = dbus.getInterface(DBUS_SERVICE) as OwnerIface;
      const onOwner = (name: string, _old: string, newOwner: string) => {
        if (name !== SERVICE || !active) return;
        void this.serial(async () => {
          this.detachAll();
          if (newOwner) await this.manageAll();
        });
        if (newOwner) void this.rescan();
      };
      iface.on("NameOwnerChanged", onOwner);
      ownerOff = () => (iface.off ?? iface.removeListener)?.call(iface, "NameOwnerChanged", onOwner);
    } catch (e) {
      console.error("atrium: NameOwnerChanged subscription failed", e);
    }

    await this.serial(() => this.manageAll());
    await this.rescan();
    const timer = setInterval(() => { if (active) void this.rescan(); }, this.rescanMs);

    return () => {
      active = false;
      clearInterval(timer);
      ownerOff?.();
      if (chord) { clearTimeout(chord); chord = null; }
      if (this.handle === handle) this.handle = null;
      this.detachAll();
    };
  }
}
