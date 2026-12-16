import type { SteamState } from "../../shared/types";
import { Focusable } from "./Focusable";

/** What an empty library says, and the one thing to do about it. */
export function emptyLibraryHasAction(steam: SteamState | null): boolean {
  return !!steam && steam.installed && !steam.signedIn;
}

export function EmptyLibrary({ steam, focused, onConnect }: { steam: SteamState | null; focused: boolean; onConnect: () => void }) {
  if (!steam) return null;
  let title: string, body: string;
  if (!steam.installed) {
    title = "Steam isn’t installed";
    body = "Your games appear here once Steam is installed on this system.";
  } else if (!steam.signedIn) {
    title = "Connect Steam to see your games";
    body = "Sign in once and your installed Steam games show up here.";
  } else {
    title = "No games installed yet";
    body = "Games you install with Steam show up here.";
  }
  return (
    <div className="empty">
      <h2 className="empty-title">{title}</h2>
      <p className="empty-body">{body}</p>
      {emptyLibraryHasAction(steam) && (
        <Focusable focused={focused} onAccept={onConnect} className="btn btn-primary">Connect Steam</Focusable>
      )}
    </div>
  );
}
