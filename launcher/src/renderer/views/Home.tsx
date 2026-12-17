import { useEffect, useRef } from "react";
import type { Game, SteamState, UpdateState } from "../../shared/types";
import { Art } from "../components/Art";
import { EmptyLibrary, emptyLibraryHasAction } from "../components/EmptyLibrary";
import { Focusable } from "../components/Focusable";
import { GameCard } from "../components/GameCard";
import { PlayIcon } from "../components/icons";
import { byRecent, byTitle, featured, formatLastPlayed, formatSize } from "../format";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

interface Props {
  input: InputSlot;
  games: Game[];
  steam: SteamState | null;
  update?: UpdateState | null;
  onPlay: (g: Game) => void;
  onOpen: (g: Game) => void;
  onConnect: () => void;
  onOpenUpdates?: () => void;
}

export function Home({ input, games: all, steam, update, onPlay, onOpen, onConnect, onOpenUpdates }: Props) {
  // Home is for playing: owned games that are not installed appear only in the Library.
  const games = all.filter((g) => g.installed);
  const banner = update?.kind === "downloaded" && !!onOpenUpdates;
  const hero = featured(games);
  const recent = games.filter((g) => g.lastPlayed).sort(byRecent).slice(0, 10);
  const installed = games.filter((g) => g.installed).sort(byTitle);
  const rowsOf = (prefix: string, list: Game[]): FocusItem[] => list.map((g) => ({ id: `${prefix}:${g.id}`, onAccept: () => onOpen(g) }));

  const bannerRow: FocusItem[][] = banner ? [[{ id: "update", onAccept: onOpenUpdates }]] : [];
  const rows: FocusItem[][] = [...bannerRow, ...(hero
    ? [[{ id: "play", onAccept: () => onPlay(hero) }], rowsOf("continue", recent), rowsOf("installed", installed)]
    : [emptyLibraryHasAction(steam) ? [{ id: "connect", onAccept: onConnect }] : []])];
  // The banner sits above everything, but the primary action keeps the initial focus.
  const grid = useFocusGrid(rows, { row: banner ? 1 : 0, col: 0 });
  // The banner can appear or go away while the user is on Home; keep focus on what it was on.
  const lastFocused = useRef<string | undefined>(undefined);
  const wasBanner = useRef(banner);
  useEffect(() => {
    if (wasBanner.current !== banner && lastFocused.current) grid.focus(lastFocused.current);
    wasBanner.current = banner;
    lastFocused.current = grid.focusedId;
  });
  const bannerEl = banner && (
    <Focusable focused={grid.focusedId === "update"} onAccept={onOpenUpdates} className="update-banner">
      Update ready, restart to apply
    </Focusable>
  );
  bind(input, grid.handle);

  if (!hero) {
    return <main className="view view-home is-empty">{bannerEl}<EmptyLibrary steam={steam} focused={grid.focusedId === "connect"} onConnect={onConnect} /></main>;
  }

  const meta = [formatLastPlayed(hero.lastPlayed), formatSize(hero.sizeBytes)].filter(Boolean);
  return (
    <main className="view view-home">
      {bannerEl}
      <section className="hero" data-testid="hero" data-scrolled={grid.focusedId !== "play" ? "true" : "false"}>
        <div className="hero-art"><Art key={hero.id} src={hero.art.hero} title={hero.title} kind="hero" /></div>
        <div className="hero-content">
          <h1 className="hero-title">{hero.title}</h1>
          <p className="hero-meta">{meta.map((m) => <span key={m}>{m}</span>)}</p>
          <Focusable focused={grid.focusedId === "play"} onAccept={() => onPlay(hero)} className="btn btn-primary btn-play">
            <PlayIcon />Play
          </Focusable>
        </div>
      </section>
      <Shelf title="Continue" prefix="continue" games={recent} focusedId={grid.focusedId} onOpen={onOpen} />
      <Shelf title="Installed" prefix="installed" games={installed} focusedId={grid.focusedId} onOpen={onOpen} />
    </main>
  );
}

function Shelf({ title, prefix, games, focusedId, onOpen }: { title: string; prefix: string; games: Game[]; focusedId?: string; onOpen: (g: Game) => void }) {
  if (games.length === 0) return null;
  return (
    <section className="shelf">
      <h2 className="shelf-title">{title}</h2>
      <div className="shelf-track">
        {games.map((g) => <GameCard key={g.id} game={g} focused={focusedId === `${prefix}:${g.id}`} onOpen={() => onOpen(g)} />)}
      </div>
    </section>
  );
}
