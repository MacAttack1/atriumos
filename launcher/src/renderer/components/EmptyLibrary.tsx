import type { SteamLibraryState, SteamState } from "../../shared/types";
import { Focusable } from "./Focusable";

/** What an empty library says, and the one thing to do about it. */
export function emptyLibraryHasAction(steam: SteamState | null): boolean {
  return !!steam && steam.installed && !steam.signedIn;
}

/** Signed in to Steam, but the owned-games list was never connected. */
export function canSeeAllSteamGames(steam: SteamState | null, lib: SteamLibraryState | null | undefined): boolean {
  return !!steam && steam.installed && steam.signedIn && !!lib && !lib.connected;
}

export function EmptyLibrary({ steam, lib, focused, onConnect, onConnectLibrary }: {
  steam: SteamState | null; lib?: SteamLibraryState | null; focused: boolean; onConnect: () => void; onConnectLibrary?: () => void;
}) {
  if (!steam) return null;
  const seeAll = canSeeAllSteamGames(steam, lib);
  let title: string, body: string;
  if (!steam.installed) {
    title = "Steam isn’t installed";
    body = "Your games appear here once Steam is installed on this system.";
  } else if (!steam.signedIn) {
    title = "Connect Steam to see your games";
    body = "Sign in once and your installed Steam games show up here.";
  } else if (seeAll) {
    title = "No games installed yet";
    body = "See every game you own on Steam and install them from here.";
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
      {seeAll && (
        <Focusable focused={focused} onAccept={onConnectLibrary} className="btn btn-primary">See all your Steam games</Focusable>
      )}
    </div>
  );
}
