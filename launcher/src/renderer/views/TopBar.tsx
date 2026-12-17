import { useEffect, useState } from "react";
import { APP_NAME, type SystemStatus } from "../../shared/types";
import { BoltIcon, WifiIcon } from "../components/icons";

export const TABS = ["Home", "Library", "Settings"] as const;
/** "Downloads" is reachable from a game page; it joins TABS with its own view. */
export type Tab = (typeof TABS)[number] | "Downloads";

const CLOCK_MS = 30_000;
const timeText = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => clearInterval(t);
  }, []);
  return <time className="clock num" dateTime={now.toISOString()}>{timeText(now)}</time>;
}

function Battery({ percent, charging }: { percent: number; charging: boolean }) {
  const low = percent <= 15 && !charging;
  return (
    <span className={`battery${low ? " is-low" : ""}`} aria-label={`Battery ${percent}%${charging ? ", charging" : ""}`}>
      <span className="battery-body" aria-hidden="true">
        <span className="battery-fill" style={{ width: `${Math.max(4, Math.min(100, percent))}%` }} />
        {charging && <span className="battery-bolt"><BoltIcon /></span>}
      </span>
      <span className="num" aria-hidden="true">{percent}%</span>
    </span>
  );
}

export function TopBar({ tab, status, onTab }: { tab: Tab; status: SystemStatus | null; onTab: (t: Tab) => void }) {
  return (
    <header className="topbar">
      <span className="wordmark">{APP_NAME}</span>
      <nav className="tabs">
        <span className="bumper" aria-hidden="true">LB</span>
        <div role="tablist" aria-label="Sections" className="tablist">
          {TABS.map((t) => (
            <button key={t} type="button" role="tab" tabIndex={-1} aria-selected={t === tab} className="tab"
              onMouseDown={(e) => e.preventDefault()} onClick={() => onTab(t)}>{t}</button>
          ))}
        </div>
        <span className="bumper" aria-hidden="true">RB</span>
      </nav>
      <div className="status">
        {status && (
          <span className={`wifi${status.wifiConnected ? "" : " is-off"}`}
            aria-label={status.wifiConnected ? `Wi-Fi connected${status.wifiSsid ? `: ${status.wifiSsid}` : ""}` : "Wi-Fi not connected"}>
            <WifiIcon on={status.wifiConnected} />
          </span>
        )}
        {status && status.batteryPercent !== null && <Battery percent={status.batteryPercent} charging={status.charging} />}
        <Clock />
      </div>
    </header>
  );
}
