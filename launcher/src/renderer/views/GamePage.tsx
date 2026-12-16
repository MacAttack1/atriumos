import type { Game } from "../../shared/types";
import { Art } from "../components/Art";
import { Focusable } from "../components/Focusable";
import { PlayIcon } from "../components/icons";
import { formatSize, lastPlayedText } from "../format";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid } from "../nav/useFocusGrid";

export function GamePage({ input, game, onPlay }: { input: InputSlot; game: Game; onPlay: (g: Game) => void }) {
  const grid = useFocusGrid([[{ id: "play", onAccept: () => onPlay(game) }]]);
  bind(input, grid.handle);
  const size = formatSize(game.sizeBytes);
  return (
    <main className="view view-game" data-testid="game-page">
      <div className="game-backdrop"><Art src={game.art.hero} title={game.title} kind="hero" /></div>
      <div className="game-body">
        <div className="game-cover"><Art src={game.art.portrait} title={game.title} kind="portrait" /></div>
        <div className="game-info">
          <h1 className="game-title">{game.title}</h1>
          <Focusable focused={grid.focusedId === "play"} onAccept={() => onPlay(game)} className="btn btn-primary btn-play">
            <PlayIcon />Play
          </Focusable>
          <dl className="facts">
            <div><dt>Last played</dt><dd>{lastPlayedText(game.lastPlayed) ?? "Not yet"}</dd></div>
            {size && <div><dt>Size on disk</dt><dd className="num">{size}</dd></div>}
            <div><dt>Store</dt><dd>Steam</dd></div>
          </dl>
        </div>
      </div>
    </main>
  );
}
