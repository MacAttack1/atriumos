import { useCallback, useEffect, useRef, useState } from "react";
import type { BusyState, Game, InputAction, InstallResult, ReleaseInfo, SessionState, SteamLibraryState, SteamState, SystemStatus, UpdateState } from "../shared/types";
import { applyAccent, loadAccent, saveAccent } from "./accent";
import { useInput } from "./input/useInput";
import type { Handler } from "./nav/bind";
import { Downloads } from "./views/Downloads";
import { GamePage } from "./views/GamePage";
import { Home } from "./views/Home";
import { InGamePanel } from "./views/InGamePanel";
import { Launching } from "./views/Launching";
import { Library } from "./views/Library";
import { QuickMenu } from "./views/QuickMenu";
import { Settings } from "./views/Settings";
import { TABS, TopBar, type Tab } from "./views/TopBar";

const SYSTEM_POLL_MS = 5_000;
const UPDATE_POLL_MS = 30 * 60_000;

/** A failed or busy re-check must not hide an update that is already staged. */
const keepStaged = (prev: UpdateState | null, next: UpdateState): UpdateState =>
  prev?.kind === "downloaded" && (next.kind === "error" || next.kind === "busy") ? prev : next;

/** What the notice says while a Steam window is opening or framed above the launcher. */
function busyText(b: BusyState): string {
  if (b?.flow === "installDialog") return b.phase === "opening" ? "Opening Steam’s install window…" : "Finish in Steam’s window above.";
  if (b?.phase === "opening") return "Opening Steam…";
  return "Sign in to Steam in the window above.";
}

export function App() {
  const api = window.atrium;
  const [session, setSession] = useState<SessionState>({ kind: "home" });
  const [tab, setTab] = useState<Tab>("Home");
  const [page, setPage] = useState<Game | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [games, setGames] = useState<Game[] | null>(null);
  const [steam, setSteam] = useState<SteamState | null>(null);
  const [lib, setLib] = useState<SteamLibraryState | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [accent, setAccent] = useState(loadAccent);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  // True while Steam's sign-in window is up. Input belongs to that window (InputPlumber is in pass mode),
  // so this launcher must not act on the same presses; read through the ref inside the input handler.
  const [connecting, setConnecting] = useState(false);
  const connectingRef = useRef(false);
  // A Steam window the main process frames above the launcher (opening or open); input is for it, not for us.
  const [busy, setBusy] = useState<BusyState>(null);
  const busyRef = useRef<BusyState>(null);
  // After the web sign-in the owned list loads in the background; libraryChanged ends this.
  const [libLoading, setLibLoading] = useState(false);
  const updateBusyRef = useRef(false);
  // Set when the Home banner sends the user to Settings, so Settings opens on the Updates action.
  const focusUpdates = useRef(false);

  // One slot per layer; each view points its slot at its current handler while rendering.
  const viewSlot = useRef<Handler | null>(null);
  const pageSlot = useRef<Handler | null>(null);
  const panelSlot = useRef<Handler | null>(null);
  const quickSlot = useRef<Handler | null>(null);

  const lastKind = useRef<SessionState["kind"]>("home");

  const loadLibrary = useCallback(() => {
    api.library().then(setGames, (e) => { console.error("atrium: library failed", e); setGames((g) => g ?? []); });
  }, [api]);
  const loadSteam = useCallback(() => {
    api.steamState().then(setSteam, (e) => console.error("atrium: steamState failed", e));
  }, [api]);
  const loadLib = useCallback(() => {
    api.steamLibraryState().then(setLib, (e) => console.error("atrium: steamLibraryState failed", e));
  }, [api]);
  const loadSystem = useCallback(() => {
    api.system().then(setStatus, (e) => console.error("atrium: system failed", e));
  }, [api]);

  const pollUpdate = useCallback(() => {
    api.updateStatus().then((u) => setUpdate((p) => keepStaged(p, u)), (e) => console.error("atrium: updateStatus failed", e));
  }, [api]);
  useEffect(() => {
    pollUpdate();
    const t = setInterval(pollUpdate, UPDATE_POLL_MS);
    return () => clearInterval(t);
  }, [pollUpdate]);

  const runUpdate = useCallback((call: () => Promise<UpdateState>) => {
    if (updateBusyRef.current) return;
    updateBusyRef.current = true;
    setUpdateBusy(true);
    call().then(
      (u) => setUpdate((p) => keepStaged(p, u)),
      (e) => setUpdate((p) => keepStaged(p, { kind: "error", current: p?.current ?? null, message: e instanceof Error ? e.message : String(e) })),
    ).finally(() => { updateBusyRef.current = false; setUpdateBusy(false); });
  }, []);
  const checkUpdate = () => runUpdate(() => api.checkForUpdates());
  const downloadUpdate = () => runUpdate(() => api.downloadUpdate());
  const restartToUpdate = () => { api.restartToUpdate().catch((e) => console.error("atrium: restartToUpdate failed", e)); };
  const openUpdates = () => { focusUpdates.current = true; setPage(null); setTab("Settings"); };

  useEffect(() => {
    loadLibrary();
    loadSteam();
    loadLib();
    loadSystem();
    api.release().then(setRelease, () => setRelease(null));
    // No need to poll while a game has the whole screen.
    const timer = setInterval(() => { if (lastKind.current !== "inGame") loadSystem(); }, SYSTEM_POLL_MS);
    return () => clearInterval(timer);
  }, [api, loadLibrary, loadSteam, loadLib, loadSystem]);

  // Session changes come from the main process. Coming back home re-reads the library.
  // A renderer that mounts (or reloads) mid-game asks for the current session once; an event
  // that arrives before that answer is newer, so it wins.
  useEffect(() => {
    let heard = false;
    const apply = (s: SessionState) => {
      if (s.kind === "home" && lastKind.current !== "home") loadLibrary();
      if (s.kind !== "overlay" && lastKind.current === "overlay") setQuickOpen(false);
      // The in-game Quick Menu chord opens the overlay with the Quick Menu already up.
      if (s.kind === "overlay" && s.quick && lastKind.current !== "overlay") setQuickOpen(true);
      lastKind.current = s.kind;
      setSession(s);
    };
    const off = api.onSession((s) => { heard = true; apply(s); });
    api.session().then((s) => { if (!heard) apply(s); }, (e) => console.error("atrium: session failed", e));
    return off;
  }, [api, loadLibrary]);

  // Background changes (owned list fetched, session expired, a download finished) re-read the library.
  useEffect(() => api.onLibraryChanged(() => { setLibLoading(false); loadLibrary(); loadLib(); }), [api, loadLibrary, loadLib]);
  useEffect(() => api.onBusy((b) => { busyRef.current = b; setBusy(b); }), [api]);

  // Over a running game the main process owns `back` (it resumes the game) unless a modal is open.
  useEffect(() => {
    if (session.kind !== "overlay") return;
    api.quickMenu(quickOpen).catch((e) => console.error("atrium: quickMenu failed", e));
  }, [api, quickOpen, session.kind]);

  useEffect(() => { applyAccent(accent); }, [accent]);
  useEffect(() => { if (quickOpen) loadSystem(); }, [quickOpen, loadSystem]);

  const chooseAccent = (c: string) => { setAccent(c); saveAccent(c); applyAccent(c); };
  // After sign-in, Steam's state and the library both change (on a fresh device the library appears now).
  const connect = () => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    const done = () => { connectingRef.current = false; setConnecting(false); };
    api.connectSteam().then(
      () => { done(); loadSteam(); loadLibrary(); },
      (e) => { done(); console.error("atrium: connectSteam failed", e); },
    );
  };
  // The library web sign-in owns the input while it is up, like connect(). It resolves as soon as the
  // sign-in finished; the owned list then loads in the background (a quiet line, never a block).
  const connectLibrary = () => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    const done = () => { connectingRef.current = false; setConnecting(false); };
    api.connectSteamLibrary().then(
      (ok) => { done(); if (ok) { setLibLoading(true); loadLib(); loadLibrary(); } },
      (e) => { done(); console.error("atrium: connectSteamLibrary failed", e); },
    );
  };
  const disconnectLibrary = () => {
    api.disconnectSteamLibrary().then(
      () => { loadLib(); loadLibrary(); },
      (e) => console.error("atrium: disconnectSteamLibrary failed", e),
    );
  };
  // Install can take minutes; input is never blocked for it (the main process drops input while Steam's dialog is up).
  const install = (g: Game): Promise<InstallResult> => api.install(g.id);
  // A finished download: reload the library and swap the open page for the now-installed game.
  const installed = (g: Game) => {
    api.library().then((list) => { setGames(list); setPage((p) => (p && p.id === g.id ? list.find((x) => x.id === g.id) ?? p : p)); },
      (e) => console.error("atrium: library failed", e));
  };
  const loadDownloads = useCallback(() => api.downloads(), [api]);
  const play = (g: Game) => { void api.launch(g.id); };
  const switchTab = (t: Tab) => { focusUpdates.current = false; setPage(null); setTab(t); };
  const viewDownloads = () => switchTab("Downloads");

  useInput((a: InputAction) => {
    if (connectingRef.current || busyRef.current) return; // a Steam window has the input; Guide cancels it in the main process
    const kind = session.kind;
    if (kind === "inGame" || kind === "launching") return; // the game (or its start-up) has the screen

    if (kind === "overlay") {
      // The main process owns home/back here and returns to the game itself.
      if (quickOpen) {
        if (a === "home") return;
        if (quickSlot.current?.(a)) return; // e.g. back cancels a power confirmation
        if (a === "back" || a === "quick") setQuickOpen(false);
        return;
      }
      if (a === "quick") { setQuickOpen(true); return; }
      if (a === "home" || a === "back") return;
      panelSlot.current?.(a);
      return;
    }

    if (a === "quick") { setQuickOpen((o) => !o); return; }
    if (a === "home") { setQuickOpen(false); switchTab("Home"); return; }
    if (quickOpen) {
      if (quickSlot.current?.(a)) return; // e.g. back cancels a power confirmation
      if (a === "back") setQuickOpen(false);
      return;
    }
    if (a === "tabPrev" || a === "tabNext") {
      const i = (TABS as readonly Tab[]).indexOf(tab) + (a === "tabNext" ? 1 : -1);
      if (i >= 0 && i < TABS.length) switchTab(TABS[i]);
      return;
    }
    if (page) {
      if (a === "back") setPage(null);
      else pageSlot.current?.(a);
      return;
    }
    viewSlot.current?.(a);
  });

  const byId = (id: string) => games?.find((g) => g.id === id);
  const quick = quickOpen && (
    <QuickMenu input={quickSlot} api={api} status={status} inGame={session.kind === "overlay"}
      onStatus={(p) => setStatus((s) => (s ? { ...s, ...p } : s))} />
  );

  if (session.kind === "inGame") return <div className="app is-ingame" />;
  if (session.kind === "launching") return <div className="app"><Launching game={byId(session.gameId)} steamRestarting={session.steamRestarting === true} /></div>;
  if (session.kind === "overlay") {
    return (
      <div className="app is-overlay">
        <InGamePanel input={panelSlot} game={byId(session.gameId)} covered={quickOpen}
          onResume={() => void api.resume()} onClose={() => void api.closeGame()} onQuick={() => setQuickOpen(true)} />
        {quick}
      </div>
    );
  }

  const list = games ?? [];
  return (
    <div className={`app${quickOpen ? " is-dimmed" : ""}`}>
      <TopBar tab={tab} status={status} onTab={switchTab} />
      {games === null ? <main className="view" aria-busy="true" /> : page ? (
        <GamePage key={page.id} input={pageSlot} game={page} onPlay={play} onInstall={install} loadDownloads={loadDownloads} onViewDownloads={viewDownloads} onInstalled={installed} />
      ) : tab === "Home" ? (
        <Home key="home" input={viewSlot} games={list} steam={steam} update={update} onPlay={play} onOpen={setPage} onConnect={connect} onOpenUpdates={openUpdates} />
      ) : tab === "Library" ? (
        <Library key="library" input={viewSlot} games={list} steam={steam} lib={lib} onOpen={setPage} onConnect={connect} onConnectLibrary={connectLibrary} />
      ) : tab === "Downloads" ? (
        <Downloads key="downloads" input={viewSlot} games={list} load={loadDownloads} />
      ) : (
        <Settings key="settings" input={viewSlot} steam={steam} accent={accent} onAccent={chooseAccent} onConnect={connect}
          lib={lib} onConnectLibrary={connectLibrary} onDisconnectLibrary={disconnectLibrary} release={release}
          update={update} updateBusy={updateBusy} focusUpdates={focusUpdates.current} onCheck={checkUpdate} onDownload={downloadUpdate}
          onRestart={restartToUpdate} loadChangelog={(a, b) => api.changelog(a, b)} />
      )}
      {quick}
      {(busy || connecting) && (
        <div className="signin-notice" role="status">
          <p>{busyText(busy)}</p>
          <p className="signin-hint">Press Home to cancel.</p>
        </div>
      )}
      {libLoading && !busy && !connecting && <p className="app-toast" role="status">Loading your Steam games…</p>}
    </div>
  );
}
