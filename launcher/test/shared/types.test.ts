import { describe, expect, it } from "vitest";
import { APP_NAME, IPC } from "../../src/shared/types";

describe("shared types", () => {
  it("keeps APP_NAME", () => expect(APP_NAME).toBe("AtriumOS"));
  it("has unique channel names equal to their keys", () => {
    for (const [k, v] of Object.entries(IPC)) expect(v).toBe(k);
    expect(new Set(Object.values(IPC)).size).toBe(Object.keys(IPC).length);
    expect(Object.keys(IPC)).toHaveLength(29);
  });
});
