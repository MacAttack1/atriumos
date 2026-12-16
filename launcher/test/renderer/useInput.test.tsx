// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";
import { useInput } from "../../src/renderer/input/useInput";
import type { InputAction } from "../../src/shared/types";

let ipcCb: ((a: InputAction) => void) | null = null;
let pads: Array<Gamepad | null> = [];
function pad(pressed: number[] = [], axes: number[] = [0, 0, 0, 0]): Gamepad {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: pressed.includes(i) ? 1 : 0 }));
  return { buttons, axes } as unknown as Gamepad;
}

beforeEach(() => {
  vi.useFakeTimers();
  ipcCb = null;
  pads = [];
  (window as unknown as { atrium: unknown }).atrium = {
    onInput: (cb: (a: InputAction) => void) => { ipcCb = cb; return () => { ipcCb = null; }; },
  };
  Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => pads });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useInput", () => {
  it("keyboard ArrowDown -> down", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(h).toHaveBeenCalledWith("down");
  });

  it("keyboard keys map", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    for (const k of ["Enter", "Escape", "Backspace", "Home", "q", "[", "]"])
      window.dispatchEvent(new KeyboardEvent("keydown", { key: k }));
    expect(h.mock.calls.map((c) => c[0])).toEqual(["accept", "back", "back", "home", "quick", "tabPrev", "tabNext"]);
  });

  it("IPC input is forwarded", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    ipcCb!("home");
    expect(h).toHaveBeenCalledWith("home");
  });

  it("gamepad button 0 -> one accept, not repeated while held", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    pads = [pad([0])];
    vi.advanceTimersByTime(200);
    expect(h.mock.calls.map((c) => c[0])).toEqual(["accept"]);
    pads = [pad([])];
    vi.advanceTimersByTime(50);
    pads = [pad([0])];
    vi.advanceTimersByTime(50);
    expect(h).toHaveBeenCalledTimes(2);
  });

  it("button mapping", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    for (const b of [1, 4, 5, 12, 13, 14, 15, 16, 8]) {
      pads = [pad([b])]; vi.advanceTimersByTime(20);
      pads = [pad([])]; vi.advanceTimersByTime(20);
    }
    expect(h.mock.calls.map((c) => c[0])).toEqual(["back", "tabPrev", "tabNext", "up", "down", "left", "right", "home", "quick"]);
  });

  it("left stick past 0.5 repeats every 220ms", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    pads = [pad([], [0, 0.8, 0, 0])];
    vi.advanceTimersByTime(20);
    expect(h).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(h).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(40);
    expect(h).toHaveBeenCalledTimes(2);
    expect(h).toHaveBeenLastCalledWith("down");
  });

  it("stick under deadzone does nothing", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    pads = [pad([], [0.4, -0.4, 0, 0])];
    vi.advanceTimersByTime(500);
    expect(h).not.toHaveBeenCalled();
  });

  it("recent IPC input suppresses the gamepad, keyboard still works", () => {
    const h = vi.fn();
    renderHook(() => useInput(h));
    ipcCb!("up");
    h.mockClear();
    pads = [pad([0])];
    vi.advanceTimersByTime(500);
    expect(h).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(h).toHaveBeenCalledWith("accept");
    // after 2s the gamepad works again
    pads = [pad([])]; vi.advanceTimersByTime(2100);
    pads = [pad([0])]; vi.advanceTimersByTime(50);
    expect(h).toHaveBeenCalledWith("accept");
  });
});
