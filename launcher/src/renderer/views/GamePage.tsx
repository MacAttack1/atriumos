import { useEffect, useState } from "react";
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
}

function progressText(item: DownloadItem): string {
  if (!item.bytesTotal) return "Downloading…";
  return `Downloading ${Math.round((item.bytesDone / item.bytesTotal) * 100)}%`;
}

export function GamePage({ input, game, onPlay, onInstall, loadDownloads, onViewDownloads }: Props) {
  const [item, setItem] = useState<DownloadItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // While a not-installed game is shown, follow its download; stop when the page goes away.
  useEffect(() => {
    if (game.installed || !loadDownloads) return;
    let live = true;
    const tick = () => {
      loadDownloads().then(
        (s) => { if (live) setItem(s.items.find((i) => i.gameId === game.id && ACTIVE.has(i.state)) ?? null); },
        () => {},
      );
    };
    tick();
    const t = setInterval(tick, DOWNLOADS_POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [game.id, game.installed, loadDownloads]);

  const install = () => {
    if (!onInstall) return;
    onInstall(game).then(
      () => setMessage("Queued — see Downloads"),
      () => setMessage("Couldn't start the download."),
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
              <Focusable focused={grid.focusedId === "install"} onAccept={install} className="btn btn-primary btn-play">Install</Focusable>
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
