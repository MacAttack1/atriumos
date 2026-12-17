import { useEffect, useRef, useState } from "react";
import type { DownloadItem, DownloadsSnapshot, Game, InstallResult } from "../../shared/types";
import { Art } from "../components/Art";
import { Focusable } from "../components/Focusable";
import { PlayIcon } from "../components/icons";
import { formatSize, lastPlayedText } from "../format";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

const DOWNLOADS_POLL_MS = 1_000;
const ACTIVE = new Set<DownloadItem["state"]>(["downloading", "queued", "paused"]);

interface Props {
  input: InputSlot;
  game: Game;
  onPlay: (g: Game) => void;
  onInstall?: (g: Game) => Promise<InstallResult>;
  loadDownloads?: () => Promise<DownloadsSnapshot>;
  onViewDownloads?: () => void;
  /** The game's download finished; the parent reloads and swaps in the installed game. */
  onInstalled?: (g: Game) => void;
}

function progressText(item: DownloadItem): string {
  if (!item.bytesTotal) return "Downloading…";
  return `Downloading ${Math.round((item.bytesDone / item.bytesTotal) * 100)}%`;
}

export function GamePage({ input, game, onPlay, onInstall, loadDownloads, onViewDownloads, onInstalled }: Props) {
  const [item, setItem] = useState<DownloadItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const onInstalledRef = useRef(onInstalled);
  onInstalledRef.current = onInstalled;

  // While a not-installed game is shown, follow its download; stop when the page goes away.
  useEffect(() => {
    if (game.installed || !loadDownloads) return;
    let live = true;
    let t: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      loadDownloads().then(
        (s) => {
          if (!live) return;
          const mine = s.items.find((i) => i.gameId === game.id);
          if (mine?.state === "done") { live = false; clearInterval(t); onInstalledRef.current?.(game); return; }
          setItem(mine && ACTIVE.has(mine.state) ? mine : null);
        },
        () => {},
      );
    };
    tick();
    t = setInterval(tick, DOWNLOADS_POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [game.id, game.installed, loadDownloads]);

  const install = () => {
    if (!onInstall || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setMessage(null);
    const settle = (m: string) => { startingRef.current = false; setStarting(false); setMessage(m); };
    onInstall(game).then(
      (r) => settle(r === "notStarted" ? "The download didn't start. Press Install to try again." : "Queued — see Downloads"),
      () => settle("Couldn't start the download."),
    );
  };

  const downloading = !game.installed && item !== null;
  const rows: FocusItem[][] = [[
    game.installed ? { id: "play", onAccept: () => onPlay(game) }
      : downloading ? { id: "view", onAccept: () => onViewDownloads?.() }
      : { id: "install", onAccept: install },
  ]];
  const grid = useFocusGrid(rows);
  bind(input, grid.handle);
  const size = formatSize(game.sizeBytes);
  return (
    <main className="view view-game" data-testid="game-page">
      <div className="game-backdrop"><Art src={game.art.hero} title={game.title} kind="hero" /></div>
      <div className="game-body">
        <div className="game-cover"><Art src={game.art.portrait} title={game.title} kind="portrait" /></div>
        <div className="game-info">
          <h1 className="game-title">{game.title}</h1>
          {game.installed ? (
            <Focusable focused={grid.focusedId === "play"} onAccept={() => onPlay(game)} className="btn btn-primary btn-play">
              <PlayIcon />Play
            </Focusable>
          ) : downloading ? (
            <>
              <p className="setting-line" role="status">{progressText(item)}</p>
              <Focusable focused={grid.focusedId === "view"} onAccept={() => onViewDownloads?.()} className="btn btn-primary btn-play">View downloads</Focusable>
            </>
          ) : (
            <>
              <Focusable focused={grid.focusedId === "install"} onAccept={install} className="btn btn-primary btn-play">{starting ? "Starting download…" : "Install"}</Focusable>
              {message && <p className="setting-line" role="status">{message}</p>}
            </>
          )}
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
