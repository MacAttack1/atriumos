import { useRef, useState } from "react";
import type { InputAction } from "../../shared/types";
import { clamp, move, type Pos } from "./focus";

export interface FocusItem {
  id: string;
  onAccept?: () => void;
  /** When set, left/right adjust this item (e.g. a slider) instead of moving focus. */
  onLeft?: () => void;
  onRight?: () => void;
}

export interface FocusGrid {
  focusedId: string | undefined;
  handle(a: InputAction): boolean;
  focus(id: string): void;
}

/**
 * Focus state for a view laid out as rows of items. The position lives in a ref too,
 * so several actions in a row act on the latest position even before React re-renders.
 */
export function useFocusGrid(rows: FocusItem[][], initial: Pos = { row: 0, col: 0 }): FocusGrid {
  const [, setTick] = useState(0);
  const posRef = useRef<Pos>(initial);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const grid = () => rowsRef.current.map((r) => r.length);
  const current = () => clamp(posRef.current, grid());
  const itemAt = (p: Pos) => rowsRef.current[p.row]?.[p.col];
  const set = (p: Pos) => { posRef.current = p; setTick((t) => t + 1); };

  const handle = (a: InputAction): boolean => {
    const p = current();
    const item = itemAt(p);
    if (a === "left" && item?.onLeft) { item.onLeft(); return true; }
    if (a === "right" && item?.onRight) { item.onRight(); return true; }
    if (a === "up" || a === "down" || a === "left" || a === "right") { set(move(p, a, grid())); return true; }
    if (a === "accept") { item?.onAccept?.(); return !!item; }
    return false;
  };

  const focus = (id: string) => {
    rowsRef.current.forEach((r, row) => r.forEach((it, col) => { if (it.id === id) set({ row, col }); }));
  };

  return { focusedId: itemAt(current())?.id, handle, focus };
}
