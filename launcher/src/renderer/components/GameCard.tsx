import { memo } from "react";
import type { Game } from "../../shared/types";
import { Art } from "./Art";
import { Focusable } from "./Focusable";

const STORE_NAME: Record<Game["store"], string> = { steam: "Steam" };

/**
 * One game in a grid or shelf. Memoized: with thousands of owned games, moving the focus re-renders
 * only the two cards whose focus changed, as long as `onOpen` is stable (it receives the game).
 */
export const GameCard = memo(function GameCard({ game, focused, onOpen }: { game: Game; focused: boolean; onOpen: (g: Game) => void }) {
  return (
    <Focusable focused={focused} onAccept={() => onOpen(game)} className={`card${game.installed ? "" : " is-not-installed"}`} testId="game-card" label={game.title}>
      <span className="card-art">
        <Art src={game.art.portrait} title={game.title} kind="portrait" />
        <span className="badge">{STORE_NAME[game.store]}</span>
        {!game.installed && <span className="badge badge-not-installed">Not installed</span>}
      </span>
      <span className="card-title">{game.title}</span>
    </Focusable>
  );
});
