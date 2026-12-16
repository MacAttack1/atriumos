// Small line icons, drawn on a 24px grid with a 1.75 stroke.
const P = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

export const WifiIcon = ({ on }: { on: boolean }) => (
  <svg {...P} aria-hidden="true">
    <path d="M2.5 9a14 14 0 0 1 19 0" opacity={on ? 1 : 0.35} />
    <path d="M5.5 12.5a9.5 9.5 0 0 1 13 0" opacity={on ? 1 : 0.35} />
    <path d="M8.75 16a5 5 0 0 1 6.5 0" opacity={on ? 1 : 0.35} />
    <circle cx="12" cy="19.25" r="1" fill="currentColor" stroke="none" opacity={on ? 1 : 0.35} />
    {!on && <path d="M4 4l16 16" />}
  </svg>
);
export const SunIcon = () => (
  <svg {...P} aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></svg>
);
export const SpeakerIcon = ({ muted }: { muted?: boolean }) => (
  <svg {...P} aria-hidden="true">
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <><path d="M15.5 9a4 4 0 0 1 0 6" /><path d="M18 6.5a7.5 7.5 0 0 1 0 11" /></>}
  </svg>
);
export const BluetoothIcon = () => (<svg {...P} aria-hidden="true"><path d="M7 7l10 10-5 4.5V2.5L17 7 7 17" /></svg>);
export const BoltIcon = () => (<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 4 14h7l-1.5 8L20 10h-7z" /></svg>);
export const LeafIcon = () => (<svg {...P} aria-hidden="true"><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" /><path d="M5 19l7-7" /></svg>);
export const GaugeIcon = () => (<svg {...P} aria-hidden="true"><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l4-5" /></svg>);
export const RocketIcon = () => (<svg {...P} aria-hidden="true"><path d="M12 3c3 2 5 5.5 5 10l-2.5 3h-5L7 13c0-4.5 2-8 5-10z" /><circle cx="12" cy="10" r="1.5" /><path d="M9.5 19.5 12 21l2.5-1.5" /></svg>);
export const MoonIcon = () => (<svg {...P} aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" /></svg>);
export const RestartIcon = () => (<svg {...P} aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4.5 3.5v3.7h3.7" /></svg>);
export const PowerIcon = () => (<svg {...P} aria-hidden="true"><path d="M12 3v8" /><path d="M6.5 6.5a7.5 7.5 0 1 0 11 0" /></svg>);
export const DesktopIcon = () => (<svg {...P} aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M9 20h6M12 16v4" /></svg>);
export const SearchIcon = () => (<svg {...P} aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>);
export const PlayIcon = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" /></svg>);
