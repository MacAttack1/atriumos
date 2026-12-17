import type { Game } from "../../shared/types";
import { Art } from "../components/Art";

/** Full-screen, calm "Starting …" while the game's window comes up (after a Steam restart, if one is running). */
export function Launching({ game, steamRestarting }: { game: Game | undefined; steamRestarting?: boolean }) {
  const title = game?.title ?? "your game";
  return (
    <div className="launching" role="status">
      <div className="launching-art"><Art src={game?.art.hero} title={title} kind="hero" /></div>
      <div className="launching-content">
        <p className="launching-title">Starting {title}…</p>
        {steamRestarting && <p className="launching-note">Steam is restarting…</p>}
        <div className="launching-bar" aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}
