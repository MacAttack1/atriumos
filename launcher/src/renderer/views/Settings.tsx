import { useEffect, useRef, useState } from "react";
import type { ChangeEntry, ReleaseInfo, SteamLibraryState, SteamState, UpdateState } from "../../shared/types";
import { Focusable } from "../components/Focusable";
import { ACCENTS } from "../accent";
import { syncedText } from "../format";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

interface Props {
  input: InputSlot;
  steam: SteamState | null;
  accent: string;
  onAccent: (c: string) => void;
  onConnect: () => void;
  lib?: SteamLibraryState | null;
  onConnectLibrary?: () => void;
  onDisconnectLibrary?: () => void;
  release: ReleaseInfo | null;
  update?: UpdateState | null;
  updateBusy?: boolean;
  /** Open with the Updates action focused (arriving from the Home banner). */
  focusUpdates?: boolean;
  onCheck?: () => void;
  onDownload?: () => void;
  onRestart?: () => void;
  loadChangelog?: (from: string, to: string) => Promise<ChangeEntry[]>;
}

function updateLine(u: UpdateState | null | undefined, busy: boolean): string {
  if (busy) return "Working…";
  if (!u) return "Checking…";
  switch (u.kind) {
    case "upToDate": return "You’re up to date.";
    case "available": return `Version ${u.next.version ?? "newer"} is available.`;
    case "downloaded": return "Update ready. Restart to apply it. Your games and settings are kept.";
    case "busy": return "Another update operation is in progress.";
    case "error": return `Couldn't check for updates: ${u.message}`;
  }
}

/** Everything that changed between the installed version and the one that's coming. */
function useChangelog(u: UpdateState | null | undefined, load?: Props["loadChangelog"]): ChangeEntry[] {
  const [entries, setEntries] = useState<ChangeEntry[]>([]);
  const from = u?.kind === "available" || u?.kind === "downloaded" ? u.current.revision : null;
  const to = u?.kind === "available" || u?.kind === "downloaded" ? u.next.revision : null;
  useEffect(() => {
    setEntries([]);
    if (!load || !from || !to) return;
    let live = true;
    load(from, to).then((e) => { if (live) setEntries(e); }, () => {});
    return () => { live = false; };
  }, [load, from, to]);
  return entries;
}

function steamLine(s: SteamState | null): string {
  if (!s) return "Checking…";
  if (!s.installed) return "Steam isn’t installed on this system.";
  if (!s.signedIn) return "Not signed in. Connect Steam to see your games.";
  return s.running ? "Signed in and running in the background." : "Signed in.";
}

export function Settings({ input, steam, accent, onAccent, onConnect, lib, onConnectLibrary, onDisconnectLibrary, release, update, updateBusy = false, focusUpdates, onCheck, onDownload, onRestart, loadChangelog }: Props) {
  const kind = update?.kind;
  const action = updateBusy ? null : kind === "downloaded" ? { label: "Restart to update", run: onRestart }
    : kind === "available" ? { label: "Download", run: onDownload } : { label: "Check for updates", run: onCheck };
  const act = () => { action?.run?.(); };
  const changes = useChangelog(update, loadChangelog);
  const canConnect = !!steam && steam.installed && !steam.signedIn;
  // An expired session can always be reconnected: it was connected before.
  const libActionable = !!lib && (lib.connected || lib.expired || !!steam?.signedIn);
  // Disconnect forgets the owned list, so it takes a second press (like the power confirmations).
  const [confirming, setConfirmingState] = useState(false);
  const confirmingRef = useRef(false);
  const setConfirming = (v: boolean) => { confirmingRef.current = v; setConfirmingState(v); };
  const libraryAction = () => {
    if (!lib?.connected) { onConnectLibrary?.(); return; }
    if (!confirmingRef.current) { setConfirming(true); return; }
    setConfirming(false);
    onDisconnectLibrary?.();
  };
  const libraryLabel = lib?.connected ? (confirming ? "Press again to disconnect" : "Disconnect") : lib?.expired ? "Reconnect" : "Connect";
  const synced = lib ? syncedText(lib.lastSync) : null;
  const libraryLine = !lib ? "" : lib.connected ? `Connected${synced ? ` · ${synced}` : ""}`
    : lib.expired ? `Sign-in expired${synced ? ` · ${synced}` : ""}` : "Not connected";
  const rows: FocusItem[][] = [
    canConnect ? [{ id: "connect", onAccept: onConnect }] : [],
    lib && libActionable ? [{ id: "library", onAccept: libraryAction }] : [],
    ACCENTS.map((a) => ({ id: `accent:${a.color}`, onAccept: () => onAccent(a.color) })),
    [{ id: "update", onAccept: act }],
  ];
  const grid = useFocusGrid(rows, { row: focusUpdates ? 3 : canConnect ? 0 : 2, col: 0 });
  bind(input, (a) => {
    if (confirmingRef.current && a !== "accept") setConfirming(false); // anything else cancels the confirmation
    return grid.handle(a);
  });

  return (
    <main className="view view-settings">
      <div className="settings-column">
        <h1 className="view-title">Settings</h1>

        <section className="setting">
          <h2 className="setting-title">Steam</h2>
          <p className="setting-line">{steamLine(steam)}</p>
          {canConnect && (
            <Focusable focused={grid.focusedId === "connect"} onAccept={onConnect} className="btn btn-primary">Connect Steam</Focusable>
          )}
        </section>

        {lib && (
          <section className="setting">
            <h2 className="setting-title">Steam library</h2>
            <p className="setting-line">{libraryLine}</p>
            {lib.expired && <p className="setting-line">Your owned games stay listed. Reconnect to keep them up to date.</p>}
            {libActionable ? (
              <Focusable focused={grid.focusedId === "library"} onAccept={libraryAction}
                className={`btn${lib.connected && !confirming ? "" : " btn-primary"}`}>{libraryLabel}</Focusable>
            ) : <p className="setting-line">Sign in to Steam first.</p>}
          </section>
        )}

        <section className="setting">
          <h2 className="setting-title">Accent color</h2>
          <p className="setting-line">Used for focus, buttons and highlights.</p>
          <div className="swatches">
            {ACCENTS.map((a) => (
              <Focusable key={a.color} focused={grid.focusedId === `accent:${a.color}`} onAccept={() => onAccent(a.color)}
                className="swatch" testId="swatch" label={a.name} pressed={a.color === accent} extra={{ "data-color": a.color }}>
                <span className="swatch-dot" style={{ background: a.color }} />
              </Focusable>
            ))}
          </div>
        </section>

        <section className="setting">
          <h2 className="setting-title">Updates</h2>
          <dl className="facts">
            <div><dt>Current version</dt><dd className="num">{update?.current?.version ?? release?.version ?? "Unknown"}</dd></div>
          </dl>
          <p className="setting-line" role="status">{updateLine(update, updateBusy)}</p>
          {action && (
            <Focusable focused={grid.focusedId === "update"} onAccept={act}
              className={`btn${kind === "downloaded" || kind === "available" ? " btn-primary" : ""}`}>{action.label}</Focusable>
          )}
          {changes.length > 0 && (
            <div className="whats-new">
              <h3 className="setting-subtitle">What’s new</h3>
              <ul className="changes">
                {changes.map((c) => <li key={c.sha}><span>{c.title}</span><span className="num change-sha">{c.sha}</span></li>)}
              </ul>
            </div>
          )}
        </section>

        <section className="setting">
          <h2 className="setting-title">System</h2>
          <dl className="facts">
            <div><dt>Name</dt><dd>{release?.name ?? "AtriumOS"}</dd></div>
            <div><dt>Version</dt><dd className="num">{release?.version ?? "Unknown"}</dd></div>
          </dl>
        </section>
      </div>
    </main>
  );
}
