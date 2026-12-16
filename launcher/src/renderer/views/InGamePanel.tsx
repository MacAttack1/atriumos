import type { Game } from "../../shared/types";
import { Art } from "../components/Art";
import { Focusable } from "../components/Focusable";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid } from "../nav/useFocusGrid";

interface Props {
  input: InputSlot;
  game: Game | undefined;
  onResume: () => void;
  onClose: () => void;
  onQuick: () => void;
  /** True while the Quick Menu covers the panel: focus stays put, nothing is highlighted. */
  covered: boolean;
}

/** Compact panel shown over a running game. The main process owns home/back here. */
export function InGamePanel({ input, game, onResume, onClose, onQuick, covered }: Props) {
  const grid = useFocusGrid([
    [{ id: "resume", onAccept: onResume }],
    [{ id: "close", onAccept: onClose }],
    [{ id: "quick", onAccept: onQuick }],
  ]);
  bind(input, (a) => (a === "up" || a === "down" || a === "accept" ? grid.handle(a) : false));
  const f = (id: string) => !covered && grid.focusedId === id;
  const title = game?.title ?? "Your game";
  return (
    <div className="ingame-scrim">
      <aside className="ingame" aria-label="Game menu">
        <div className="ingame-head">
          <div className="ingame-cover"><Art src={game?.art.portrait} title={title} kind="portrait" /></div>
          <div>
            <p className="ingame-state">Now playing</p>
            <h2 className="ingame-title">{title}</h2>
          </div>
        </div>
        <div className="ingame-actions">
          <Focusable focused={f("resume")} onAccept={onResume} className="btn btn-primary btn-block">Resume</Focusable>
          <Focusable focused={f("close")} onAccept={onClose} className="btn btn-block">Close game</Focusable>
          <Focusable focused={f("quick")} onAccept={onQuick} className="btn btn-block">Quick Menu</Focusable>
        </div>
      </aside>
    </div>
  );
}
