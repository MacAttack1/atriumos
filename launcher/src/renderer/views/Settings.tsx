import type { ReleaseInfo, SteamState } from "../../shared/types";
import { Focusable } from "../components/Focusable";
import { ACCENTS } from "../accent";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

interface Props {
  input: InputSlot;
  steam: SteamState | null;
  accent: string;
  onAccent: (c: string) => void;
  onConnect: () => void;
  release: ReleaseInfo | null;
}

function steamLine(s: SteamState | null): string {
  if (!s) return "Checking…";
  if (!s.installed) return "Steam isn’t installed on this system.";
  if (!s.signedIn) return "Not signed in. Connect Steam to see your games.";
  return s.running ? "Signed in and running in the background." : "Signed in.";
}

export function Settings({ input, steam, accent, onAccent, onConnect, release }: Props) {
  const canConnect = !!steam && steam.installed && !steam.signedIn;
  const rows: FocusItem[][] = [
    canConnect ? [{ id: "connect", onAccept: onConnect }] : [],
    ACCENTS.map((a) => ({ id: `accent:${a.color}`, onAccept: () => onAccent(a.color) })),
  ];
  const grid = useFocusGrid(rows);
  bind(input, grid.handle);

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
