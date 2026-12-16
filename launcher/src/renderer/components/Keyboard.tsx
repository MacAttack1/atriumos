import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

const ROWS = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

interface Props { input: InputSlot; value: string; onChange: (v: string) => void; onClose: () => void }

/** On-screen keyboard: letters and digits, plus Space, Delete and Done. Back closes it. */
export function Keyboard({ input, value, onChange, onClose }: Props) {
  const rows: FocusItem[][] = [
    ...ROWS.map((r) => [...r].map((ch) => ({ id: ch, onAccept: () => onChange(value + ch) }))),
    [
      { id: "space", onAccept: () => onChange(value + " ") },
      { id: "delete", onAccept: () => onChange(value.slice(0, -1)) },
      { id: "done", onAccept: onClose },
    ],
  ];
  const grid = useFocusGrid(rows);
  bind(input, (a) => {
    if (a === "back") { onClose(); return true; }
    if (a === "action") { onChange(value.slice(0, -1)); return true; }
    return grid.handle(a);
  });
  const key = (id: string, text: string, cls = "", label?: string) => (
    <button key={id} type="button" tabIndex={-1} aria-label={label} className={`key ${cls}`}
      data-focused={grid.focusedId === id ? "true" : "false"}
      onMouseDown={(e) => e.preventDefault()} onClick={rows.flat().find((r) => r.id === id)?.onAccept}>
      {text}
    </button>
  );
  return (
    <div className="osk" data-testid="osk" role="group" aria-label="On-screen keyboard">
      {ROWS.map((r) => <div className="osk-row" key={r}>{[...r].map((ch) => key(ch, ch))}</div>)}
      <div className="osk-row">
        {key("space", "Space", "key-wide")}
        {key("delete", "Delete", "key-mid")}
        {key("done", "Done", "key-mid key-done")}
      </div>
    </div>
  );
}
