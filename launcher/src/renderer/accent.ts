/** The six accent colors. The first is the default. */
export const ACCENTS = [
  { color: "#5E9CFF", name: "Blue" },
  { color: "#4CC2A4", name: "Teal" },
  { color: "#9B8CFF", name: "Violet" },
  { color: "#F2A65A", name: "Amber" },
  { color: "#F27A8C", name: "Rose" },
  { color: "#C7CDD6", name: "Silver" },
] as const;
export const DEFAULT_ACCENT = ACCENTS[0].color;
const KEY = "atrium.accent";

export function loadAccent(): string {
  try {
    const v = localStorage.getItem(KEY);
    if (v && ACCENTS.some((a) => a.color === v)) return v;
  } catch { /* storage unavailable: use the default */ }
  return DEFAULT_ACCENT;
}

export function saveAccent(color: string): void {
  try { localStorage.setItem(KEY, color); } catch { /* storage unavailable: keep it for this session only */ }
}

export function applyAccent(color: string): void {
  document.documentElement.style.setProperty("--accent", color);
}
