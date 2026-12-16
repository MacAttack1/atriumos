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
function fakeBus(opts: { devices?: number; failDevice?: number } = {}) {
  const n = opts.devices ?? 2;
  const calls: string[] = [];
  const handlers: Handler[] = [];
  const mkIface = (name: string, idx: number) => ({
    SetInterceptActivation: vi.fn(async (t: string[], target: string) => {
      calls.push(`activate:${idx}:${t.join(",")}:${target}`);
    }),
    on: (sig: string, h: Handler) => { if (sig === "InputEvent") handlers.push(h); },
    name,
  });
  const props = {
    Set: vi.fn(async (iface: string, prop: string, v: { signature: string; value: number }) => {
      calls.push(`set:${prop}:${v.signature}:${v.value}`);
    }),
    Get: vi.fn(async (_i: string, prop: string) => ({ value: [`/dbus/target${prop}`] })),
  };
  const bus: BusLike = {
    getProxyObject: vi.fn(async (_s: string, path: string) => {
      if (path === "/org/shadowblip/InputPlumber") {
        return {
          nodes: [
            ...Array.from({ length: n }, (_, i) => `/org/shadowblip/InputPlumber/CompositeDevice${i}`),
            "/org/shadowblip/InputPlumber/Manager",
          ],
          getInterface: () => ({}),
        };
      }
      return {
        nodes: [],
        getInterface: (name: string) => {
          if (name === "org.freedesktop.DBus.Properties") return props;
          if (name === "org.shadowblip.Input.DBusDevice") return mkIface(name, 0);
          return mkIface(name, Number(path.match(/(\d+)$/)?.[1] ?? 0));
        },
      };
    }),
  } as unknown as BusLike;
  return { bus, calls, handlers, props };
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
    await ip.setMode("all");
    expect(calls).toEqual(["set:InterceptMode:u:2", "set:InterceptMode:u:2"]);
  });

  it("a failing device does not abort the others", async () => {
    const { bus, calls, props } = fakeBus({ devices: 2 });
    props.Set.mockRejectedValueOnce(new Error("boom"));
    const ip = new InputPlumber(bus);
    await ip.connect();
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
});
