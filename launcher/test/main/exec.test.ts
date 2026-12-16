import { describe, expect, it } from "vitest";
import { run } from "../../src/main/exec";

describe("run", () => {
  it("returns stdout and code 0", async () => {
    const r = await run("echo", ["hi"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("hi\n");
  });
  it("returns non-zero exits as values", async () => {
    const r = await run("false", []);
    expect(r.code).toBe(1);
  });
  it("maps a timeout to code 124", async () => {
    const r = await run("sleep", ["5"], { timeoutMs: 100 });
    expect(r.code).toBe(124);
  });
  it("maps a missing command to code 127", async () => {
    const r = await run("atrium-no-such-command", []);
    expect(r.code).toBe(127);
    expect(r.stderr.length).toBeGreaterThan(0);
  });
});
