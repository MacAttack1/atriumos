import { describe, expect, it } from "vitest";
import { APP_NAME } from "../src/shared/types";

describe("scaffold", () => {
  it("names the app", () => {
    expect(APP_NAME).toBe("AtriumOS");
  });
});
