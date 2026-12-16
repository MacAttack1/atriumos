import type { RefObject } from "react";
import type { InputAction } from "../../shared/types";

/** A view's input handler; returns true when it used the action. */
export type Handler = (a: InputAction) => boolean;
export type InputSlot = RefObject<Handler | null>;

/** Points the slot at this view's latest handler (called during render, so it is never stale). */
export function bind(slot: InputSlot, handler: Handler): void {
  slot.current = handler;
}
