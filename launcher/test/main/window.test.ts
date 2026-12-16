import { describe, it, expect } from "vitest";
import { windowOptions } from "../../src/main/window";

describe("windowOptions", () => {
  it("is a frameless, full-screen, transparent window so the game shows behind the overlay", () => {
    const o = windowOptions("/x/preload.js");
    expect(o.transparent).toBe(true);
    expect(o.backgroundColor).toBe("#00000000");
    expect(o.frame).toBe(false);
    expect(o.fullscreen).toBe(true);
    expect(o.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, preload: "/x/preload.js" });
  });
});
