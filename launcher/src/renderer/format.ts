import type { Game } from "../shared/types";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

/** Size on disk in binary units (1 GB = 1024³ bytes), like Downloads and Steam: "40.0 GB", "300 MB". */
export function formatSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / MIB))} MB`;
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

/** One collator for every title comparison (a library can hold thousands of games). */
const titles = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
export const byTitle = (a: Game, b: Game) => titles.compare(a.title, b.title);
export const byRecent = (a: Game, b: Game) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0);

/** The most recently played game, else the first installed one alphabetically. */
export function featured(games: Game[]): Game | undefined {
  const played = games.filter((g) => g.lastPlayed).sort(byRecent);
  return played[0] ?? [...games].sort(byTitle)[0];
}

/** "Synced just now", "… 5 minutes ago", "… 2 hours ago", "… 3 days ago" for a time in ms (Date.now()). */
export function syncedText(ms: number | null | undefined, now = Date.now()): string | null {
  if (!ms) return null;
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return "Synced just now";
  const plural = (n: number, unit: string) => `Synced ${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (s < 3600) return plural(Math.floor(s / 60), "minute");
  if (s < 86_400) return plural(Math.floor(s / 3600), "hour");
  return plural(Math.floor(s / 86_400), "day");
}

/** Binary units with one decimal, like Steam shows: "12.3 GB", "850.0 MB". */
export function formatBytes(bytes: number): string {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(1)} GB`;
  return `${(bytes / MIB).toFixed(1)} MB`;
}

/** "24.0 MB/s", or null when the speed is unknown or zero. */
export function formatSpeed(bytesPerSec: number | null): string | null {
  if (!bytesPerSec || bytesPerSec <= 0) return null;
  return `${formatBytes(bytesPerSec)}/s`;
}

/** "about 12 min", "about 2 h 5 min", "less than a minute"; null when it cannot be known. */
export function formatTimeLeft(bytesDone: number, bytesTotal: number | null, bytesPerSec: number | null): string | null {
  if (!bytesTotal || !bytesPerSec || bytesPerSec <= 0) return null;
  const seconds = Math.max(0, bytesTotal - bytesDone) / bytesPerSec;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `about ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `about ${h} h` : `about ${h} h ${m} min`;
}

/** "12.3 GB of 40.1 GB", or just the amount done when the total is unknown. */
export function formatProgress(bytesDone: number, bytesTotal: number | null): string {
  return bytesTotal ? `${formatBytes(bytesDone)} of ${formatBytes(bytesTotal)}` : formatBytes(bytesDone);
}

/** "312 GB" for a whole-number free-space figure. */
export function formatCapacity(bytes: number): string {
  return `${Math.round(bytes / GIB)} GB`;
}
