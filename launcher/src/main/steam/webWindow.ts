import { BrowserWindow, session } from "electron";
import { withTimeout } from "../timeout";
import type { SignInWindow, SteamWebAccess } from "./service";

/** The Steam web session lives only here, under the launcher's userData folder. */
export const STEAM_WEB_PARTITION = "persist:steam-web";
const LOGIN_URL = "https://store.steampowered.com/login/";
const STORE_URL = "https://store.steampowered.com";
const LOGIN_COOKIE = "steamLoginSecure";
const FETCH_TIMEOUT_MS = 15_000;
const COOKIE_TIMEOUT_MS = 5_000;
const COOKIE_POLL_MS = 1_000;
const SIGN_IN_LIMIT_MS = 10 * 60_000;

/** Only Steam's own https pages may load in the sign-in window. */
export function isSteamUrl(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  return ["steampowered.com", "steamcommunity.com"].some((d) => h === d || h.endsWith(`.${d}`));
}

let hardened = false;

/**
 * The persist:steam-web session. The first use hardens it: no permission (camera, notifications,
 * ...) is ever granted and no download is ever saved.
 */
function steamSession(): Electron.Session {
  const ses = session.fromPartition(STEAM_WEB_PARTITION);
  if (!hardened) {
    hardened = true;
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on("will-download", (e, item) => { e.preventDefault(); item.cancel(); });
  }
  return ses;
}

async function hasLoginCookie(): Promise<boolean> {
  const cookies = await withTimeout(steamSession().cookies.get({ url: STORE_URL, name: LOGIN_COOKIE }), COOKIE_TIMEOUT_MS, "Steam cookie read");
  return cookies.length > 0;
}

/** Requests and sign-in state through the persist:steam-web session. */
export const steamWebAccess: SteamWebAccess = {
  async fetchJson(url) {
    const abort = new AbortController();
    try {
      return await withTimeout((async () => {
        const res = await steamSession().fetch(url, { signal: abort.signal, credentials: "include", headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`Steam ${res.status}`);
        return res.json() as Promise<unknown>;
      })(), FETCH_TIMEOUT_MS, "Steam web request");
    } finally {
      abort.abort(); // stops a request that timed out
    }
  },
  signedIn: hasLoginCookie,
  async clearStorage() {
    await withTimeout(steamSession().clearStorageData(), COOKIE_TIMEOUT_MS, "Steam session clear");
  },
};

/**
 * Steam's web sign-in (the page offers a QR code for the Steam phone app) in a frameless full-screen
 * window with no preload. `done` is true once Steam's login cookie appears (checked every second),
 * false when the window closes first, its page crashes, on close(), or after 10 minutes.
 */
export async function openSteamWebSignIn(): Promise<SignInWindow> {
  steamSession(); // hardened before the window's first request
  const win = new BrowserWindow({
    fullscreen: true,
    frame: false,
    backgroundColor: "#0E1014",
    webPreferences: { partition: STEAM_WEB_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Only the page itself is held to Steam's hosts; a redirect inside an embedded frame (a captcha) is left alone.
  win.webContents.on("will-navigate", (e) => { if (!isSteamUrl(e.url)) e.preventDefault(); });
  win.webContents.on("will-redirect", (e) => { if (e.isMainFrame && !isSteamUrl(e.url)) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  let settle: (ok: boolean) => void = () => {};
  const done = new Promise<boolean>((resolve) => {
    let settled = false;
    const poll = setInterval(() => {
      void hasLoginCookie().then((ok) => { if (ok) settle(true); }, () => {});
    }, COOKIE_POLL_MS);
    const limit = setTimeout(() => settle(false), SIGN_IN_LIMIT_MS);
    settle = (ok) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(limit);
      if (!win.isDestroyed()) win.close();
      resolve(ok);
    };
  });
  win.on("closed", () => settle(false));
  // A crashed page would leave a dead window up until the 10 minute limit.
  win.webContents.on("render-process-gone", (_e, details) => {
    console.error("atrium: Steam sign-in page is gone", details?.reason);
    settle(false);
  });
  win.loadURL(LOGIN_URL).catch((e) => console.error("atrium: Steam sign-in page failed to load", e));
  return { windowId: win.getNativeWindowHandle().readUInt32LE(0), done, close: () => settle(false) };
}
