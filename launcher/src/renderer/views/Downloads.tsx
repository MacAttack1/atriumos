import { useEffect, useState } from "react";
import type { DownloadItem, DownloadsSnapshot, Game } from "../../shared/types";
import { Art } from "../components/Art";
import { formatCapacity, formatProgress, formatSpeed, formatTimeLeft } from "../format";
import { bind, type InputSlot } from "../nav/bind";

const POLL_MS = 1000;
const WAITING = new Set<DownloadItem["state"]>(["queued", "paused"]);

interface Props {
  input: InputSlot;
  games: Game[];
  load: () => Promise<DownloadsSnapshot>;
}

function Row({ item, game, active }: { item: DownloadItem; game?: Game; active?: boolean }) {
  const total = item.bytesTotal;
  const pct = total ? Math.min(100, Math.round((item.bytesDone / total) * 100)) : 0;
  const speed = item.state === "downloading" ? formatSpeed(item.bytesPerSec) : null;
  const left = item.state === "downloading" ? formatTimeLeft(item.bytesDone, total, item.bytesPerSec) : null;
  const stateText = item.state === "queued" ? "Queued" : item.state === "paused" ? "Paused" : item.state === "failed" ? "Failed" : null;
  return (
    <li className={`download-row${active ? " is-active" : ""}`} data-testid="download-row">
      {game && <Art src={game.art.portrait} title={game.title} kind="portrait" className="download-art" />}
      <div className="download-body">
        <h3 className="download-title">{item.title}</h3>
        {item.state !== "done" && item.state !== "failed" && (
          <>
            <div className="progress" role="progressbar" aria-label={`${item.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <span style={{ width: `${pct}%` }} />
            </div>
            <p className="download-meta num">
              {[formatProgress(item.bytesDone, total), speed, left].filter(Boolean).join(" · ")}
            </p>
          </>
        )}
        {stateText && <p className="download-state">{stateText}</p>}
        {item.store === "steam" && <p className="download-note">Steam manages this download</p>}
      </div>
    </li>
  );
}

export function Downloads({ input, games, load }: Props) {
  const [snap, setSnap] = useState<DownloadsSnapshot | null>(null);

  // Poll only while this view is mounted; a failed poll keeps the last snapshot.
  useEffect(() => {
    let alive = true;
    const poll = () => { load().then((s) => { if (alive) setSnap(s); }, () => {}); };
    poll();
    const t = setInterval(poll, POLL_MS);
    return () => { alive = false; clearInterval(t); };
  }, [load]);

  // Nothing here is actionable; swallow input so it never reaches another view.
  bind(input, () => true);

  const items = snap?.items ?? [];
  const active = items.filter((i) => i.state === "downloading");
  const waiting = items.filter((i) => WAITING.has(i.state));
  const finished = items.filter((i) => i.state === "done" || i.state === "failed");
  const drives = snap?.drives ?? [];
  const empty = active.length + waiting.length + finished.length === 0;
  const art = (i: DownloadItem) => games.find((g) => g.id === i.gameId);

  return (
    <main className="view view-downloads" data-testid="downloads" aria-busy={snap === null}>
      <h1 className="view-title">Downloads</h1>
      {snap && empty && <p className="downloads-empty">No downloads right now.</p>}
      {active.length > 0 && <ul className="download-list">{active.map((i) => <Row key={i.gameId} item={i} game={art(i)} active />)}</ul>}
      {waiting.length > 0 && <>
        <h2 className="download-heading">Up next</h2>
        <ul className="download-list">{waiting.map((i) => <Row key={i.gameId} item={i} game={art(i)} />)}</ul>
      </>}
      {finished.length > 0 && <>
        <h2 className="download-heading">Finished</h2>
        <ul className="download-list">{finished.map((i) => <Row key={i.gameId} item={i} game={art(i)} />)}</ul>
      </>}
      {drives.length > 0 && <>
        <h2 className="download-heading">Storage</h2>
        <ul className="drive-list">
          {drives.map((d) => (
            <li key={d.path} className="drive num">{d.label} — {formatCapacity(d.freeBytes)} free of {formatCapacity(d.totalBytes)}</li>
          ))}
        </ul>
      </>}
    </main>
  );
}
