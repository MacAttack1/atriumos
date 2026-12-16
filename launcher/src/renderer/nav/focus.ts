/** Item count per row. Rows may be empty; focus skips them. */
export type Grid = number[];
export interface Pos { row: number; col: number }
export type Dir = "up" | "down" | "left" | "right";

/** Clamps a position onto the grid (nearest non-empty row, column within that row). */
export function clamp(pos: Pos, grid: Grid): Pos {
  if (!grid.some((n) => n > 0)) return { row: 0, col: 0 };
  let row = Math.min(Math.max(pos.row, 0), grid.length - 1);
  if (grid[row] === 0) {
    let up = row - 1, down = row + 1;
    while (up >= 0 && grid[up] === 0) up--;
    while (down < grid.length && grid[down] === 0) down++;
    row = down < grid.length ? down : up;
  }
  return { row, col: Math.min(Math.max(pos.col, 0), grid[row] - 1) };
}

/** Spatial move on a rows × items grid. Never leaves the grid; clamps the column to the target row. */
export function move(pos: Pos, dir: Dir, grid: Grid): Pos {
  const p = clamp(pos, grid);
  if (!grid.some((n) => n > 0)) return p;
  if (dir === "left") return { row: p.row, col: Math.max(p.col - 1, 0) };
  if (dir === "right") return { row: p.row, col: Math.min(p.col + 1, grid[p.row] - 1) };
  const step = dir === "down" ? 1 : -1;
  for (let r = p.row + step; r >= 0 && r < grid.length; r += step) {
    if (grid[r] > 0) return { row: r, col: Math.min(p.col, grid[r] - 1) };
  }
  return p;
}
