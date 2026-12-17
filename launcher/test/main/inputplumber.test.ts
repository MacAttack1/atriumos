import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { InputPlumber, mapEvent, type BusLike } from "../../src/main/input/inputplumber";
import type { InputAction } from "../../src/shared/types";

describe("mapEvent", () => {
  const table: Array<[string, InputAction]> = [
    ["ui_up", "up"], ["ui_down", "down"], ["ui_left", "left"], ["ui_right", "right"],
    ["ui_accept", "accept"], ["ui_back", "back"], ["ui_guide", "home"],
    ["ui_quick", "quick"], ["ui_quick2", "quick"], ["ui_l1", "tabPrev"], ["ui_r1", "tabNext"],
    ["ui_action", "action"], ["ui_context", "context"],
  ];
  it.each(table)("%s press -> %s", (ev, act) => expect(mapEvent(ev, 1)).toBe(act));
  it.each(table)("%s release -> null", (ev) => expect(mapEvent(ev, 0)).toBeNull());
  it("unknown -> null", () => expect(mapEvent("ui_other", 1)).toBeNull());
});

type Handler = (event: string, value: number) => void;
/** A fake InputPlumber: device i has the D-Bus target /dbus/target<i>. `setDevices` changes the device list. */
function fakeBus(opts: { devices?: number; failDevice?: number } = {}) {
  let devs = Array.from({ length: opts.devices ?? 2 }, (_, i) => i);
  const calls: string[] = [];
  const handlers: Handler[] = [];
  const byTarget = new Map<string, Handler[]>();
  const setOn: number[] = []; // device index of every successful InterceptMode Set
  const ownerHandlers: Array<(name: string, oldOwner: string, newOwner: string) => void> = [];
  const managerSets: string[] = []; // every property Set on the Manager object
  const profiles: Array<{ idx: number; yaml: string }> = []; // every LoadProfileFromYaml
  const props = {
    Set: vi.fn(async (_iface: string, prop: string, v: { signature: string; value: number }) => {
      calls.push(`set:${prop}:${v.signature}:${v.value}`);
    }),
    Get: vi.fn(async (_i: string, _prop: string) => ({ value: [] as string[] })),
  };
  const deviceObj = (idx: number) => ({
    nodes: [],
    getInterface: (name: string) => {
      if (name === "org.freedesktop.DBus.Properties") {
        return {
          Set: async (i: string, p: string, v: { signature: string; value: number }) => { await props.Set(i, p, v); setOn.push(idx); },
          Get: async (i: string, p: string) => { await props.Get(i, p); return { value: [`/dbus/target${idx}`] }; },
        };
      }
      return {
        LoadProfileFromYaml: vi.fn(async (yaml: string) => { profiles.push({ idx, yaml }); }),
        SetInterceptActivation: vi.fn(async (t: string[], target: string) => {
          calls.push(`activate:${idx}:${t.join(",")}:${target}`);
        }),
      };
    },
  });
  const targetObj = (path: string) => ({
    nodes: [],
    getInterface: () => ({
      on: (sig: string, h: Handler) => {
        if (sig !== "InputEvent") return;
        handlers.push(h);
        byTarget.set(path, [...(byTarget.get(path) ?? []), h]);
      },
      off: (sig: string, h: Handler) => {
        if (sig !== "InputEvent") return;
        byTarget.set(path, (byTarget.get(path) ?? []).filter((x) => x !== h));
      },
    }),
  });
  const bus: BusLike = {
    getProxyObject: vi.fn(async (_s: string, path: string) => {
      if (path === "/org/freedesktop/DBus") {
        return { nodes: [], getInterface: () => ({ on: (_sig: string, h: (n: string, o: string, nw: string) => void) => { ownerHandlers.push(h); }, off: () => {} }) };
      }
      if (path === "/org/shadowblip/InputPlumber") {
        return {
          nodes: [...devs.map((i) => `/org/shadowblip/InputPlumber/CompositeDevice${i}`), "/org/shadowblip/InputPlumber/Manager"],
          getInterface: () => ({}),
        };
      }
      if (path.startsWith("/dbus/target")) return targetObj(path);
      if (path === "/org/shadowblip/InputPlumber/Manager") {
        return {
          nodes: [],
          getInterface: () => ({
            Set: async (iface: string, prop: string, v: { signature: string; value: unknown }) => {
              managerSets.push(`${iface}:${prop}:${v.signature}:${String(v.value)}`);
            },
          }),
        };
      }
      return deviceObj(Number(path.match(/(\d+)$/)?.[1] ?? 0));
    }),
  } as unknown as BusLike;
  /** Sends an event as if it came from device idx's D-Bus target. */
  const fire = (idx: number, ev: string, v = 1) => { for (const h of byTarget.get(`/dbus/target${idx}`) ?? []) h(ev, v); };
  const ownerChanged = (newOwner: string) => { for (const h of ownerHandlers) h("org.shadowblip.InputPlumber", ":1.1", newOwner); };
  return { bus, calls, handlers, props, setOn, fire, ownerChanged, managerSets, profiles, setDevices: (d: number[]) => { devs = d; } };
}

describe("InputPlumber", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("connect resolves false when service is absent", async () => {
    const bus = { getProxyObject: vi.fn().mockRejectedValue(new Error("no service")) } as unknown as BusLike;
    expect(await new InputPlumber(bus).connect()).toBe(false);
  });

  it("devices lists only CompositeDeviceN children", async () => {
    const { bus } = fakeBus({ devices: 2 });
    const ip = new InputPlumber(bus);
    expect(await ip.connect()).toBe(true);
    expect(await ip.devices()).toEqual([
      "/org/shadowblip/InputPlumber/CompositeDevice0",
      "/org/shadowblip/InputPlumber/CompositeDevice1",
    ]);
  });

  it("pass mode activates guide intercept before InterceptMode=1 on each device", async () => {
    const { bus, calls } = fakeBus({ devices: 2 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    await ip.onAction(() => {});
    await ip.setMode("pass");
    expect(calls).toEqual([
      "activate:0:Gamepad:Button:Guide:Gamepad:Button:Guide", "set:InterceptMode:u:1",
      "activate:1:Gamepad:Button:Guide:Gamepad:Button:Guide", "set:InterceptMode:u:1",
    ]);
  });

  it("all mode sets InterceptMode=2 only", async () => {
    const { bus, calls } = fakeBus({ devices: 2 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    await ip.onAction(() => {});
    await ip.setMode("all");
    expect(calls).toEqual(["set:InterceptMode:u:2", "set:InterceptMode:u:2"]);
  });

  it("a failing device does not abort the others", async () => {
    const { bus, calls, props } = fakeBus({ devices: 2 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    await ip.onAction(() => {});
    props.Set.mockRejectedValueOnce(new Error("boom"));
    await ip.setMode("all");
    expect(calls).toEqual(["set:InterceptMode:u:2"]);
  });

  async function subscribed() {
    const { bus, handlers } = fakeBus({ devices: 1 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    const got: InputAction[] = [];
    const off = await ip.onAction((a) => got.push(a));
    return { handlers, got, off };
  }

  it("plain events map through", async () => {
    const { handlers, got } = await subscribed();
    handlers[0]("ui_down", 1); handlers[0]("ui_down", 0);
    expect(got).toEqual(["down"]);
  });

  it("guide then accept 100ms apart -> single quick", async () => {
    const { handlers, got } = await subscribed();
    handlers[0]("ui_guide", 1);
    vi.advanceTimersByTime(100);
    handlers[0]("ui_accept", 1);
    vi.advanceTimersByTime(1000);
    expect(got).toEqual(["quick"]);
  });

  it("guide then accept 300ms apart -> home, accept", async () => {
    const { handlers, got } = await subscribed();
    handlers[0]("ui_guide", 1);
    vi.advanceTimersByTime(300);
    handlers[0]("ui_accept", 1);
    expect(got).toEqual(["home", "accept"]);
  });

  it("unsubscribe stops delivery", async () => {
    const { handlers, got, off } = await subscribed();
    off();
    handlers[0]("ui_up", 1);
    expect(got).toEqual([]);
  });

  describe("devices that appear later (late pads, re-enumeration, InputPlumber restart)", () => {
    async function watching(devices: number) {
      const f = fakeBus({ devices });
      const ip = new InputPlumber(f.bus);
      await ip.connect();
      const got: InputAction[] = [];
      const off = await ip.onAction((a) => got.push(a));
      return { ...f, ip, got, off };
    }

    it("a device added after onAction is found within 5 s, gets events delivered and the current mode", async () => {
      const w = await watching(1);
      await w.ip.setMode("all");
      w.setDevices([0, 1]);
      w.setOn.length = 0;
      await vi.advanceTimersByTimeAsync(5000);
      w.fire(1, "ui_down");
      expect(w.got).toEqual(["down"]);
      expect(w.setOn).toEqual([1]); // only the new device; device 0 already has the mode
      expect(w.calls.at(-1)).toBe("set:InterceptMode:u:2");
    });

    it("a new device gets pass mode with the Guide activation when the game is running", async () => {
      const w = await watching(1);
      await w.ip.setMode("pass");
      w.setDevices([0, 1]);
      w.calls.length = 0;
      await vi.advanceTimersByTimeAsync(5000);
      expect(w.calls).toEqual(["activate:1:Gamepad:Button:Guide:Gamepad:Button:Guide", "set:InterceptMode:u:1"]);
    });

    it("setMode only touches devices whose events the launcher is subscribed to", async () => {
      const w = await watching(1);
      w.setDevices([0, 1]); // not rescanned yet
      await w.ip.setMode("all");
      expect(w.setOn).toEqual([0]);
    });

    it("a removed device is unsubscribed", async () => {
      const w = await watching(2);
      w.setDevices([1]);
      await vi.advanceTimersByTimeAsync(5000);
      w.fire(0, "ui_up");
      w.fire(1, "ui_down");
      expect(w.got).toEqual(["down"]);
    });

    it("InputPlumber restarting (NameOwnerChanged) resubscribes and re-applies the mode right away", async () => {
      const w = await watching(1);
      await w.ip.setMode("all");
      w.setOn.length = 0;
      w.ownerChanged(":1.99");
      await vi.advanceTimersByTimeAsync(0);
      expect(w.setOn).toEqual([0]);
      w.fire(0, "ui_up");
      expect(w.got).toEqual(["up"]); // one subscription, not two
    });

    it("unsubscribe stops rescanning", async () => {
      const w = await watching(1);
      w.off();
      w.setDevices([0, 1]);
      await vi.advanceTimersByTimeAsync(10_000);
      w.fire(1, "ui_up");
      expect(w.got).toEqual([]);
    });
  });

  it("a D-Bus call that never answers times out after 5 s instead of blocking every later mode change", async () => {
    const f = fakeBus({ devices: 2 });
    const ip = new InputPlumber(f.bus);
    await ip.connect();
    await ip.onAction(() => {});
    f.props.Set.mockImplementationOnce(() => new Promise(() => {}));
    let done = false;
    const p = ip.setMode("all").then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(f.setOn).toEqual([1]);
    let next = false;
    await ip.setMode("pass").then(() => { next = true; });
    expect(next).toBe(true);
  });

  // The Steam Deck's InputPlumber profile ships with auto_manage off: unless the launcher asks,
  // InputPlumber never takes the controller and no composite device ever appears.
  it("asks InputPlumber to manage all devices when listening starts", async () => {
    const { bus, managerSets } = fakeBus({ devices: 1 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    await ip.onAction(() => {});
    expect(managerSets).toEqual(["org.shadowblip.InputManager:ManageAllDevices:b:true"]);
  });

  it("asks again when InputPlumber restarts", async () => {
    const { bus, managerSets, ownerChanged } = fakeBus({ devices: 1 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    await ip.onAction(() => {});
    ownerChanged(":1.9");
    await vi.advanceTimersByTimeAsync(0);
    expect(managerSets).toHaveLength(2);
  });

  // The Deck's volume buttons come from its built-in keyboard, which InputPlumber folds into the
  // controller. Under gamescope nothing else turns them into volume changes, in game or out.
  it("loads a profile on each new device that sends the volume keys over D-Bus", async () => {
    const { bus, profiles } = fakeBus({ devices: 2 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    await ip.onAction(() => {});
    expect(profiles.map((p) => p.idx)).toEqual([0, 1]);
    const yaml = profiles[0].yaml;
    for (const [key, ev] of [["KeyVolumeUp", "ui_volume_up"], ["KeyVolumeDown", "ui_volume_down"], ["KeyMute", "ui_volume_mute"]]) {
      expect(yaml).toMatch(new RegExp(`keyboard: ${key}\\s+target_events:\\s+- dbus: ${ev}`));
    }
    expect(yaml).toMatch(/^version: 1$/m);
    expect(yaml).toMatch(/^kind: DeviceProfile$/m);
  });

  it("volume key presses go to the volume callback, in any mode, and never become actions", async () => {
    const { bus, fire } = fakeBus({ devices: 1 });
    const ip = new InputPlumber(bus);
    await ip.connect();
    const actions: InputAction[] = [];
    const vol: string[] = [];
    await ip.onAction((a) => actions.push(a), (k) => vol.push(k));
    await ip.setMode("pass");
    fire(0, "ui_volume_up"); fire(0, "ui_volume_up", 0);
    fire(0, "ui_volume_down"); fire(0, "ui_volume_mute");
    expect(vol).toEqual(["up", "down", "mute"]);
    expect(actions).toEqual([]);
  });
});

