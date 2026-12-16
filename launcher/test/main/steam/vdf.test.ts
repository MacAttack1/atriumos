import { describe, it, expect } from "vitest";
import { parseVdf, vdfGet, VdfError } from "../../../src/main/steam/vdf";

describe("parseVdf", () => {
  it("parses nested objects", () => {
    const o = parseVdf('"a" { "b" "1" "c" { "d" "2" } }');
    expect(o).toEqual({ a: { b: "1", c: { d: "2" } } });
  });
  it("handles quoted keys with spaces and escaped quotes", () => {
    const o = parseVdf('"my key" "say \\"hi\\""');
    expect(o["my key"]).toBe('say "hi"');
  });
  it("ignores // comments", () => {
    const o = parseVdf('// top\n"a" "1" // trailing\n"b" "2"');
    expect(o).toEqual({ a: "1", b: "2" });
  });
  it("vdfGet is case-insensitive", () => {
    const o = parseVdf('"StateFlags" "4"');
    expect(vdfGet(o, "stateflags")).toBe("4");
    expect(vdfGet(o, "nope")).toBeUndefined();
  });
  it("throws VdfError on unterminated input", () => {
    expect(() => parseVdf('"a" { "b" "1"')).toThrow(VdfError);
    expect(() => parseVdf('"a" "unterminated')).toThrow(VdfError);
    expect(() => parseVdf('"a" }')).toThrow(VdfError);
    expect(() => parseVdf('"a"')).toThrow(VdfError);
  });
  it.each([["\u00a0"], ["\f"], ["\v"], ["\u2028"]])("terminates on unusual whitespace %j between tokens", (ws) => {
    expect(parseVdf(`"a"${ws}"b"`)).toEqual({ a: "b" });
    expect(parseVdf(`"a"${ws}{${ws}"c"${ws}"d"${ws}}`)).toEqual({ a: { c: "d" } });
    expect(() => parseVdf(`"a"${ws}{`)).toThrow(VdfError);
  }, 5000);
});
