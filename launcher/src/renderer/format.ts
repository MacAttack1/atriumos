import type { Game } from "../shared/types";

export function formatSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** "Today", "Yesterday", "3 days ago", "Mar 4" — or null when never played. */
export function lastPlayedText(unixSeconds: number | undefined, now = Date.now()): string | null {
  if (!unixSeconds) return null;
  const then = new Date(unixSeconds * 1000);
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  const days = Math.ceil((startOfToday.getTime() - then.getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" });
}

/** One line for a hero: "Played yesterday", "Played Mar 4", "Not played yet". */
export function formatLastPlayed(unixSeconds: number | undefined, now = Date.now()): string {
  const t = lastPlayedText(unixSeconds, now);
  if (!t) return "Not played yet";
  return /^\d/.test(t) || t === "Today" || t === "Yesterday" ? `Played ${t.toLowerCase()}` : `Played ${t}`;
}

export function initials(title: string): string {
  const words = title.split(/[\s\-:_.]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  return words.slice(0, 2).map((w) => [...w][0].toUpperCase()).join("") || "?";
}

export const byTitle = (a: Game, b: Game) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
export const byRecent = (a: Game, b: Game) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0);

/** The most recently played game, else the first installed one alphabetically. */
export function featured(games: Game[]): Game | undefined {
  const played = games.filter((g) => g.lastPlayed).sort(byRecent);
  return played[0] ?? [...games].sort(byTitle)[0];
}

/** "Just now", "5 minutes ago", "2 hours ago", "3 days ago" for a unix-seconds time. */
export function syncedText(unixSeconds: number | null | undefined, now = Date.now()): string | null {
  if (!unixSeconds) return null;
  const s = Math.max(0, Math.floor(now / 1000 - unixSeconds));
  if (s < 60) return "Synced just now";
  const plural = (n: number, unit: string) => `Synced ${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (s < 3600) return plural(Math.floor(s / 60), "minute");
  if (s < 86_400) return plural(Math.floor(s / 3600), "hour");
  return plural(Math.floor(s / 86_400), "day");
}
