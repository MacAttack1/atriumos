import { useEffect, useRef } from "react";
import type { InputAction } from "../../shared/types";

const POLL_MS = 16;
const DEADZONE = 0.5;
const STICK_REPEAT_MS = 220;
const IPC_SUPPRESS_MS = 2000;

const BUTTONS: Record<number, InputAction> = {
  0: "accept", 1: "back", 4: "tabPrev", 5: "tabNext",
  12: "up", 13: "down", 14: "left", 15: "right", 16: "home", 8: "quick",
};

const KEYS: Record<string, InputAction> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Enter: "accept", Escape: "back", Backspace: "back", Home: "home",
  q: "quick", Q: "quick", "[": "tabPrev", "]": "tabNext",
};

function stickDirection(x: number, y: number): InputAction | null {
  if (Math.max(Math.abs(x), Math.abs(y)) < DEADZONE) return null;
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? "right" : "left";
  return y > 0 ? "down" : "up";
}

/** Merges IPC (InputPlumber), Gamepad API and keyboard input into one action stream. */
export function useInput(handler: (a: InputAction) => void): void {
  const ref = useRef(handler);
  ref.current = handler;

  useEffect(() => {
    let lastIpc = -Infinity;
    const down = new Set<number>();
    let stickDir: InputAction | null = null;
    let stickAt = 0;
    const emit = (a: InputAction) => ref.current(a);

    const offIpc = window.atrium.onInput((a) => { lastIpc = Date.now(); emit(a); });

    const onKey = (e: KeyboardEvent) => {
      const a = KEYS[e.key];
      if (a) emit(a);
    };
    window.addEventListener("keydown", onKey);

    const poll = () => {
      const now = Date.now();
      const pads = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p);
      if (now - lastIpc < IPC_SUPPRESS_MS) {
        // Track state silently so a held button does not fire when suppression ends.
        down.clear();
        pads.forEach((p) => Object.keys(BUTTONS).forEach((b) => { if (p.buttons[+b]?.pressed) down.add(+b); }));
        stickDir = null;
        return;
      }
      const pressedNow = new Set<number>();
      let dir: InputAction | null = null;
      for (const p of pads) {
        for (const b of Object.keys(BUTTONS)) {
          if (p.buttons[+b]?.pressed) pressedNow.add(+b);
        }
        dir = dir ?? stickDirection(p.axes[0] ?? 0, p.axes[1] ?? 0);
      }
      for (const b of pressedNow) if (!down.has(b)) emit(BUTTONS[b]);
      down.clear();
      pressedNow.forEach((b) => down.add(b));

      if (!dir) stickDir = null;
      else if (dir !== stickDir || now - stickAt >= STICK_REPEAT_MS) {
        stickDir = dir;
        stickAt = now;
        emit(dir);
      }
    };
    const timer = setInterval(poll, POLL_MS);

    return () => {
      offIpc();
      window.removeEventListener("keydown", onKey);
      clearInterval(timer);
    };
  }, []);
}
