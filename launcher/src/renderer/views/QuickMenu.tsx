import { useRef, useState, type ReactNode } from "react";
import type { AtriumApi, SystemStatus } from "../../shared/types";
import { Focusable } from "../components/Focusable";
import { Slider } from "../components/Slider";
import {
  BluetoothIcon, DesktopIcon, GaugeIcon, LeafIcon, MoonIcon, PowerIcon, RestartIcon, RocketIcon, SpeakerIcon, SunIcon, WifiIcon,
} from "../components/icons";
import { bind, type InputSlot } from "../nav/bind";
import { useFocusGrid, type FocusItem } from "../nav/useFocusGrid";

type Profile = NonNullable<SystemStatus["powerProfile"]>;
const PROFILES: Array<{ id: Profile; label: string; icon: ReactNode }> = [
  { id: "power-saver", label: "Power saver", icon: <LeafIcon /> },
  { id: "balanced", label: "Balanced", icon: <GaugeIcon /> },
  { id: "performance", label: "Performance", icon: <RocketIcon /> },
];
const STEP = 5;

type PowerAction = "sleep" | "restart" | "shutdown" | "desktop";
/** Power actions that end the session ask first; Sleep resumes where it left off, so it doesn't. */
type Confirmable = Exclude<PowerAction, "sleep">;
const CONFIRM: Record<Confirmable, { title: string; action: string }> = {
  restart: { title: "Restart?", action: "Restart" },
  shutdown: { title: "Shut down?", action: "Shut Down" },
  desktop: { title: "Switch to Desktop?", action: "Switch to Desktop" },
};
const clamp100 = (v: number) => Math.min(100, Math.max(0, v));

interface Props {
  input: InputSlot;
  api: AtriumApi;
  status: SystemStatus | null;
  /** Optimistic local update after a control changes. */
  onStatus: (patch: Partial<SystemStatus>) => void;
  /** Open over a running game: confirmations warn that unsaved progress is lost. */
  inGame?: boolean;
}

export function QuickMenu({ input, api, status, onStatus, inGame = false }: Props) {
  const s = status;
  // Mirrored in a ref so a second press in the same frame sees the confirmation.
  const [confirm, setConfirmState] = useState<Confirmable | null>(null);
  const confirmRef = useRef<Confirmable | null>(null);
  const setConfirm = (c: Confirmable | null) => { confirmRef.current = c; setConfirmState(c); };
  const doPower = (id: PowerAction) => {
    if (id === "sleep") void api.power("sleep");
    else setConfirm(id);
  };
  const confirmed = () => {
    const c = confirmRef.current;
    setConfirm(null);
    if (c) void api.power(c);
  };
  const nudge = (key: "brightness" | "volume", d: number) => {
    const old = s?.[key];
    if (old === null || old === undefined) return;
    const v = clamp100(old + d);
    if (v === old) return;
    onStatus({ [key]: v });
    void (key === "brightness" ? api.setBrightness(v) : api.setVolume(v));
  };
  const toggles: FocusItem[] = s ? [
    { id: "mute", onAccept: () => { onStatus({ muted: !s.muted }); void api.setMuted(!s.muted); } },
    { id: "wifi", onAccept: () => { onStatus({ wifiConnected: !s.wifiConnected }); void api.setWifi(!s.wifiConnected); } },
    ...(s.bluetoothOn === null ? [] : [{ id: "bluetooth", onAccept: () => { onStatus({ bluetoothOn: !s.bluetoothOn }); void api.setBluetooth(!s.bluetoothOn); } }]),
  ] : [];
  const profiles: FocusItem[] = s?.powerProfile ? PROFILES.map((p) => ({
    id: `profile:${p.id}`, onAccept: () => { onStatus({ powerProfile: p.id }); void api.setPowerProfile(p.id); },
  })) : [];
  const power = (id: PowerAction) => ({ id: `power:${id}`, onAccept: () => doPower(id) });

  const rows: FocusItem[][] = [
    [{ id: "brightness", onLeft: () => nudge("brightness", -STEP), onRight: () => nudge("brightness", STEP) }],
    [{ id: "volume", onLeft: () => nudge("volume", -STEP), onRight: () => nudge("volume", STEP) }],
    toggles,
    profiles,
    [power("sleep"), power("restart")],
    [power("shutdown"), power("desktop")],
  ];
  const grid = useFocusGrid(rows);
  // While a confirmation is up it takes every action: A confirms, B cancels.
  bind(input, (a) => {
    if (!confirmRef.current) return grid.handle(a);
    if (a === "accept") confirmed();
    else if (a === "back") setConfirm(null);
    return true;
  });
  const f = (id: string) => grid.focusedId === id;

  return (
    <div className="quick-scrim">
      <aside className="quick" role="dialog" aria-label="Quick Menu">
        <h2 className="quick-title">Quick Menu</h2>
        <div className="quick-group">
          <Slider id="brightness" label="Brightness" value={s?.brightness ?? null} focused={f("brightness")} icon={<SunIcon />} />
          <Slider id="volume" label="Volume" value={s?.volume ?? null} focused={f("volume")} icon={<SpeakerIcon muted={s?.muted} />} muted={s?.muted} />
        </div>
        {s && (
          <div className="quick-toggles">
            <Focusable focused={f("mute")} onAccept={toggles[0].onAccept} className={`tile${s.muted ? " is-on" : ""}`} pressed={s.muted}>
              <SpeakerIcon muted /> <span>Mute</span>
            </Focusable>
            <Focusable focused={f("wifi")} onAccept={toggles[1].onAccept} className={`tile${s.wifiConnected ? " is-on" : ""}`} pressed={s.wifiConnected}>
              <WifiIcon on={s.wifiConnected} /> <span>{s.wifiConnected && s.wifiSsid ? s.wifiSsid : "Wi-Fi"}</span>
            </Focusable>
            {s.bluetoothOn !== null && (
              <Focusable focused={f("bluetooth")} onAccept={toggles[2]?.onAccept} className={`tile${s.bluetoothOn ? " is-on" : ""}`} pressed={s.bluetoothOn}>
                <BluetoothIcon /> <span>Bluetooth</span>
              </Focusable>
            )}
          </div>
        )}
        {s?.powerProfile && (
          <div className="quick-section">
            <h3 className="quick-label">Power profile</h3>
            <div className="segmented">
              {PROFILES.map((p) => (
                <Focusable key={p.id} focused={f(`profile:${p.id}`)} pressed={s.powerProfile === p.id}
                  onAccept={profiles.find((x) => x.id === `profile:${p.id}`)?.onAccept}
                  className={`segment${s.powerProfile === p.id ? " is-on" : ""}`}>
                  {p.icon}<span>{p.label}</span>
                </Focusable>
              ))}
            </div>
          </div>
        )}
        <div className="quick-power">
          <Focusable focused={f("power:sleep")} onAccept={() => doPower("sleep")} className="row-btn"><MoonIcon /><span>Sleep</span></Focusable>
          <Focusable focused={f("power:restart")} onAccept={() => doPower("restart")} className="row-btn"><RestartIcon /><span>Restart</span></Focusable>
          <Focusable focused={f("power:shutdown")} onAccept={() => doPower("shutdown")} className="row-btn"><PowerIcon /><span>Shut Down</span></Focusable>
          <Focusable focused={f("power:desktop")} onAccept={() => doPower("desktop")} className="row-btn"><DesktopIcon /><span>Switch to Desktop</span></Focusable>
        </div>
        {confirm && (
          <div className="quick-confirm" role="alertdialog" aria-label={CONFIRM[confirm].title}>
            <h3 className="quick-confirm-title">{CONFIRM[confirm].title}</h3>
            {inGame && <p className="quick-confirm-warn">Unsaved game progress will be lost.</p>}
            <div className="quick-confirm-actions">
              <Focusable focused onAccept={confirmed} className="btn btn-primary">{CONFIRM[confirm].action}</Focusable>
              <Focusable focused={false} onAccept={() => setConfirm(null)} className="btn">Cancel</Focusable>
            </div>
            <p className="quick-confirm-hint">A to confirm · B to cancel</p>
          </div>
        )}
      </aside>
    </div>
  );
}
