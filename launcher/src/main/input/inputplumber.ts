import type { InputAction } from "../../shared/types";

const SERVICE = "org.shadowblip.InputPlumber";
const ROOT = "/org/shadowblip/InputPlumber";
const COMPOSITE_IFACE = "org.shadowblip.Input.CompositeDevice";
const DBUS_DEVICE_IFACE = "org.shadowblip.Input.DBusDevice";
const PROPS_IFACE = "org.freedesktop.DBus.Properties";
const GUIDE = "Gamepad:Button:Guide";
const CHORD_WINDOW_MS = 150;

const MAP: Record<string, InputAction> = {
  ui_up: "up", ui_down: "down", ui_left: "left", ui_right: "right",
  ui_accept: "accept", ui_back: "back", ui_guide: "home",
  ui_quick: "quick", ui_quick2: "quick", ui_l1: "tabPrev", ui_r1: "tabNext",
  ui_action: "action", ui_context: "context",
};

/** Press-only mapping of an InputPlumber UI event to a launcher action. */
export function mapEvent(event: string, value: number): InputAction | null {
  if (value !== 1) return null;
  return MAP[event] ?? null;
}

/** The subset of dbus-next's MessageBus that InputPlumber uses. */
export interface BusLike {
  getProxyObject(service: string, path: string): Promise<ProxyLike>;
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

export class InputPlumber {
  private connected = false;

  constructor(private readonly bus: BusLike) {}

  async connect(): Promise<boolean> {
    try {
      await this.bus.getProxyObject(SERVICE, ROOT);
      this.connected = true;
    } catch {
      this.connected = false;
    }
    return this.connected;
  }

  async devices(): Promise<string[]> {
    try {
      const root = await this.bus.getProxyObject(SERVICE, ROOT);
      return root.nodes.filter((p) => /\/CompositeDevice\d+$/.test(p));
    } catch {
      return [];
    }
  }

  async setMode(mode: "all" | "pass"): Promise<void> {
    for (const path of await this.devices()) {
      try {
        const obj = await this.bus.getProxyObject(SERVICE, path);
        if (mode === "pass") {
          const dev = obj.getInterface(COMPOSITE_IFACE) as CompositeIface;
          await dev.SetInterceptActivation([GUIDE], GUIDE);
        }
        const props = obj.getInterface(PROPS_IFACE) as PropsIface;
        await props.Set(COMPOSITE_IFACE, "InterceptMode", await u32Variant(mode === "pass" ? 1 : 2));
      } catch {
        // One broken device must not stop the others.
      }
    }
  }

  /** Subscribes to every device's D-Bus targets. Call after connect(). */
  async onAction(cb: (a: InputAction) => void): Promise<() => void> {
    let chord: ReturnType<typeof setTimeout> | null = null;
    const emit = (a: InputAction) => cb(a);

    let active = true;
    const handle = (event: string, value: number) => {
      if (!active) return;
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

    const detach: Array<() => void> = [];
    for (const path of await this.devices()) {
      try {
        const obj = await this.bus.getProxyObject(SERVICE, path);
        const props = obj.getInterface(PROPS_IFACE) as PropsIface;
        const targets = (await props.Get(COMPOSITE_IFACE, "DBusDevices")).value as string[];
        for (const t of targets) {
          try {
            const tobj = await this.bus.getProxyObject(SERVICE, t);
            const iface = tobj.getInterface(DBUS_DEVICE_IFACE) as EventIface;
            iface.on("InputEvent", handle);
            detach.push(() => (iface.off ?? iface.removeListener)?.call(iface, "InputEvent", handle));
          } catch { /* skip this target */ }
        }
      } catch { /* skip this device */ }
    }

    return () => {
      active = false;
      if (chord) { clearTimeout(chord); chord = null; }
      for (const d of detach) d();
    };
  }
}
