import type { ReactNode } from "react";
import { Focusable } from "./Focusable";

interface Props { id: string; label: string; value: number | null; focused: boolean; icon: ReactNode; muted?: boolean }

/** A 0–100 slider row. Left/right are handled by the focus grid (±5). */
export function Slider({ id, label, value, focused, icon, muted }: Props) {
  const v = value ?? 0;
  return (
    <Focusable focused={focused} className={`slider${value === null ? " is-disabled" : ""}${muted ? " is-muted" : ""}`} testId={`slider-${id}`} label={label}>
      <span className="slider-icon" aria-hidden="true">{icon}</span>
      <span className="slider-body">
        <span className="slider-head">
          <span>{label}</span>
          <span className="num">{value === null ? "Not available" : `${v}%`}</span>
        </span>
        <span className="slider-track" role="presentation">
          <span className="slider-fill" style={{ width: `${v}%` }} />
        </span>
      </span>
    </Focusable>
  );
}
