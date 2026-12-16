import type { Game } from "../../shared/types";
import { Art } from "../components/Art";

/** Full-screen, calm "Starting …" while the game's window comes up. */
export function Launching({ game }: { game: Game | undefined }) {
  const title = game?.title ?? "your game";
  return (
    <div className="launching" role="status">
      <div className="launching-art"><Art src={game?.art.hero} title={title} kind="hero" /></div>
      <div className="launching-content">
        <p className="launching-title">Starting {title}…</p>
        <div className="launching-bar" aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}
