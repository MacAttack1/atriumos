import { useMemo, useRef, useState } from "react";
import type { Game, SteamLibraryState, SteamState } from "../../shared/types";
import { canSeeAllSteamGames, EmptyLibrary, emptyLibraryHasAction } from "../components/EmptyLibrary";
import { Focusable } from "../components/Focusable";
import { GameCard } from "../components/GameCard";
import { Keyboard } from "../components/Keyboard";
import { SearchIcon } from "../components/icons";
import { byTitle } from "../format";
import { bind, type Handler, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

export const LIBRARY_COLUMNS = 6;

interface Props {
  input: InputSlot; games: Game[]; steam: SteamState | null; lib?: SteamLibraryState | null;
  onOpen: (g: Game) => void; onConnect: () => void; onConnectLibrary?: () => void;
}

type Filter = "all" | "installed" | "notInstalled";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" }, { id: "installed", label: "Installed" }, { id: "notInstalled", label: "Not installed" },
];

export function Library({ input, games, steam, lib, onOpen, onConnect, onConnectLibrary }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [typing, setTyping] = useState(false);
  const keyboardSlot = useRef<Handler | null>(null);

  const q = query.trim().toLowerCase();
  // Sorted and filtered once per change of the list, filter or search, not on every focus move.
  const sorted = useMemo(() => [...games].sort(byTitle), [games]);
  const shown = useMemo(() => sorted
    .filter((g) => filter === "all" || (filter === "installed") === g.installed)
    .filter((g) => !q || g.title.toLowerCase().includes(q)), [sorted, filter, q]);
  // An expired web session keeps the cached owned list; the header offers Reconnect instead.
  const reconnect = !!lib?.expired;
  const seeAll = (canSeeAllSteamGames(steam, lib) || reconnect) && !!onConnectLibrary;
  const cardRows: FocusItem[][] = [];
  for (let i = 0; i < shown.length; i += LIBRARY_COLUMNS) {
    cardRows.push(shown.slice(i, i + LIBRARY_COLUMNS).map((g) => ({ id: g.id, onAccept: () => onOpen(g) })));
  }
  const openKeyboard = () => setTyping(true);
  const rows: FocusItem[][] = games.length === 0
    ? [emptyLibraryHasAction(steam) ? [{ id: "connect", onAccept: onConnect }] : seeAll ? [{ id: "connect", onAccept: onConnectLibrary }] : []]
    : [
      [{ id: "search", onAccept: openKeyboard }, ...(seeAll ? [{ id: "seeAll", onAccept: onConnectLibrary }] : [])],
      FILTERS.map((f) => ({ id: `filter:${f.id}`, onAccept: () => setFilter(f.id) })),
      ...cardRows,
    ];
  const grid = useFocusGrid(rows, { row: games.length ? 2 : 0, col: 0 });

  bind(input, (a) => {
    if (typing) return keyboardSlot.current?.(a) ?? false;
    if (a === "action" && games.length) { openKeyboard(); return true; }
    return grid.handle(a);
  });

  if (games.length === 0) {
    return <main className="view view-library is-empty"><EmptyLibrary steam={steam} lib={lib} focused={grid.focusedId === "connect"} onConnect={onConnect} onConnectLibrary={onConnectLibrary} /></main>;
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
        {seeAll && (
          <Focusable focused={!typing && grid.focusedId === "seeAll"} onAccept={onConnectLibrary} className="btn btn-primary">{reconnect ? "Reconnect" : "See all your Steam games"}</Focusable>
        )}
        <span className="library-count num">{shown.length === 1 ? "1 game" : `${shown.length} games`}</span>
      </div>
      <div className="filter-chips" role="group" aria-label="Filter games">
        {FILTERS.map((f) => (
          <Focusable key={f.id} focused={!typing && grid.focusedId === `filter:${f.id}`} onAccept={() => setFilter(f.id)}
            className="chip" testId="filter-chip" pressed={filter === f.id}>{f.label}</Focusable>
        ))}
      </div>
      {shown.length === 0 && <p className="library-none">{q ? `No games match “${query.trim()}”.` : "No games here."}</p>}
      <div className="library-grid" style={{ gridTemplateColumns: `repeat(${LIBRARY_COLUMNS}, minmax(0, 1fr))` }}>
        {shown.map((g) => <GameCard key={g.id} game={g} focused={!typing && grid.focusedId === g.id} onOpen={onOpen} />)}
      </div>
      {typing && (
        <div className="osk-sheet">
          <Keyboard input={keyboardSlot} value={query} onChange={setQuery} onClose={() => setTyping(false)} />
        </div>
      )}
    </main>
  );
}
