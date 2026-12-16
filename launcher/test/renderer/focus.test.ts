import { describe, it, expect } from "vitest";
import { move } from "../../src/renderer/nav/focus";

describe("focus.move", () => {
  it("right at the end of a row stays put", () => {
    expect(move({ row: 0, col: 2 }, "right", [3, 5])).toEqual({ row: 0, col: 2 });
  });
  it("left at the start of a row stays put", () => {
    expect(move({ row: 1, col: 0 }, "left", [3, 5])).toEqual({ row: 1, col: 0 });
  });
  it("down onto a shorter row clamps the column", () => {
    expect(move({ row: 0, col: 4 }, "down", [5, 2])).toEqual({ row: 1, col: 1 });
  });
  it("up from row 0 stays put", () => {
    expect(move({ row: 0, col: 1 }, "up", [3, 3])).toEqual({ row: 0, col: 1 });
  });
  it("down from the last row stays put", () => {
    expect(move({ row: 1, col: 0 }, "down", [3, 3])).toEqual({ row: 1, col: 0 });
  });
  it("moves within a row and between rows", () => {
    expect(move({ row: 0, col: 0 }, "right", [3, 3])).toEqual({ row: 0, col: 1 });
    expect(move({ row: 1, col: 2 }, "up", [3, 3])).toEqual({ row: 0, col: 2 });
  });
  it("skips empty rows and never leaves the grid", () => {
    expect(move({ row: 0, col: 0 }, "down", [2, 0, 4])).toEqual({ row: 2, col: 0 });
    expect(move({ row: 0, col: 0 }, "down", [2, 0])).toEqual({ row: 0, col: 0 });
    expect(move({ row: 9, col: 9 }, "left", [2, 3])).toEqual({ row: 1, col: 1 });
  });
});
