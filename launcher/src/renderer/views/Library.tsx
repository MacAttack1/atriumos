import { useRef, useState } from "react";
import type { Game, SteamState } from "../../shared/types";
import { EmptyLibrary, emptyLibraryHasAction } from "../components/EmptyLibrary";
import { Focusable } from "../components/Focusable";
import { GameCard } from "../components/GameCard";
import { Keyboard } from "../components/Keyboard";
import { SearchIcon } from "../components/icons";
import { byTitle } from "../format";
import { bind, type Handler, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

export const LIBRARY_COLUMNS = 6;

interface Props { input: InputSlot; games: Game[]; steam: SteamState | null; onOpen: (g: Game) => void; onConnect: () => void }

export function Library({ input, games, steam, onOpen, onConnect }: Props) {
  const [query, setQuery] = useState("");
  const [typing, setTyping] = useState(false);
  const keyboardSlot = useRef<Handler | null>(null);

  const q = query.trim().toLowerCase();
  const shown = [...games].sort(byTitle).filter((g) => !q || g.title.toLowerCase().includes(q));
  const cardRows: FocusItem[][] = [];
  for (let i = 0; i < shown.length; i += LIBRARY_COLUMNS) {
    cardRows.push(shown.slice(i, i + LIBRARY_COLUMNS).map((g) => ({ id: g.id, onAccept: () => onOpen(g) })));
  }
  const openKeyboard = () => setTyping(true);
  const rows: FocusItem[][] = games.length === 0
    ? [emptyLibraryHasAction(steam) ? [{ id: "connect", onAccept: onConnect }] : []]
    : [[{ id: "search", onAccept: openKeyboard }], ...cardRows];
  const grid = useFocusGrid(rows, { row: games.length ? 1 : 0, col: 0 });

  bind(input, (a) => {
    if (typing) return keyboardSlot.current?.(a) ?? false;
    if (a === "action" && games.length) { openKeyboard(); return true; }
    return grid.handle(a);
  });

  if (games.length === 0) {
    return <main className="view view-library is-empty"><EmptyLibrary steam={steam} focused={grid.focusedId === "connect"} onConnect={onConnect} /></main>;
  }

  return (
    <main className="view view-library">
      <div className="library-head">
        <h1 className="view-title">Library</h1>
        <Focusable focused={!typing && grid.focusedId === "search"} onAccept={openKeyboard} className={`search${query ? " has-query" : ""}${typing ? " is-typing" : ""}`} label="Search">
          <SearchIcon />
          <span className="search-text">{query || "Search"}</span>
          {typing && <span className="caret" aria-hidden="true" />}
        </Focusable>
        <span className="library-count num">{shown.length === 1 ? "1 game" : `${shown.length} games`}</span>
      </div>
      {shown.length === 0 && <p className="library-none">No games match “{query.trim()}”.</p>}
      <div className="library-grid" style={{ gridTemplateColumns: `repeat(${LIBRARY_COLUMNS}, minmax(0, 1fr))` }}>
        {shown.map((g) => <GameCard key={g.id} game={g} focused={!typing && grid.focusedId === g.id} onOpen={() => onOpen(g)} />)}
      </div>
      {typing && (
        <div className="osk-sheet">
          <Keyboard input={keyboardSlot} value={query} onChange={setQuery} onClose={() => setTyping(false)} />
        </div>
      )}
    </main>
  );
}
