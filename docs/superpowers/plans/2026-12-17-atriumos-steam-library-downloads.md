# Steam Library + Downloads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The library shows every Steam game the user owns (installed or not), Install works from the launcher without Steam taking over, and a new Downloads tab shows Steam download progress and free space.

**Architecture:** Owned games come from Steam's website, signed in once inside an Electron window that keeps its cookies in its own persistent partition; the main process reads the owned app IDs and looks up names, caching both on disk. Installs write a Steam app manifest marked "update required" and restart the hidden Steam client, which then downloads; if no download starts, Steam's own install dialog is brought forward, framed like the Steam sign-in. Download progress is read from the same manifests.

**Tech Stack:** Electron 45 (main: Node 22, TypeScript), React 19 renderer, Vitest + React Testing Library, existing VDF parser (`launcher/src/main/steam/vdf.ts`).

**Spec:** `docs/specs/2026-12-17-setup-stores-reset-design.md` (phase 1), on top of `docs/specs/2026-12-15-atriumos-design.md`.

## Global Constraints

- AtriumOS never asks for, sees, stores or sends a store password. Steam sign-in happens only on Steam's own web page (QR code first) or in Steam's own client.
- Steam's UI appears only when the user asked for it: the existing client sign-in, or Steam's install dialog right after the user pressed Install (fallback only), framed by AtriumOS; the launcher returns by itself.
- The Steam web session lives only on the device, in Electron partition `persist:steam-web` under the launcher's userData directory (mode 0700 already). No copy elsewhere.
- Owned-games cache: `<userData>/steam-owned.json`, file mode 0600.
- Every new D-Bus/xprop/HTTP call has a timeout; no new code path may block input.
- American English in all strings, comments and docs.
- Existing behavior stays: installed games still appear without the web sign-in; Home still shows installed games only.
- Tests: Vitest for main and renderer; `npm test` (typecheck + vitest) must pass; `tests/run-local.sh` must pass.

## Review Focus

1. **Expired or revoked Steam web session** → the library still shows installed games plus the last cached owned list, and Settings/the library show "Reconnect"; nothing throws or empties the library. (Task 1 test `expired session keeps the cache and reports disconnected`.)
2. **Large libraries (2,000+ owned apps)** → name lookups are batched (≤ 100 IDs per request) and cached; the grid renders without loading every image at once (`loading="lazy"`). (Task 1 test `looks names up in batches of 100`; Task 7 test `cards load art lazily`.)
3. **Offline at startup** → cached owned list is used; no unhandled rejection. (Task 1 test `offline uses the cache`.)
4. **Install pressed twice, or for a game already downloading** → one manifest, one Steam restart. (Task 3 test `second install of the same game is a no-op`.)
5. **Several installs within a few seconds** → Steam restarts once for the batch. (Task 3 test `installs within 5 s share one restart`.)

---

### Task 1: Steam web library (owned games + names, cached)

**Files:**
- Create: `launcher/src/main/steam/web.ts`
- Test: `launcher/test/main/steam/web.test.ts`

**Interfaces:**
- Produces:
  - `interface OwnedApp { appId: string; name: string }`
  - `interface SteamWebDeps { fetchJson(url: string): Promise<unknown>; signedIn(): Promise<boolean>; readCache(): Promise<string | null>; writeCache(text: string): Promise<void>; now(): number }`
  - `class SteamWebLibrary { constructor(d: SteamWebDeps); connected(): Promise<boolean>; owned(): Promise<OwnedApp[]>; refresh(): Promise<OwnedApp[]>; clear(): Promise<void> }`
- `owned()` returns the cache immediately (empty list if none) and is cheap; `refresh()` fetches, merges, writes the cache, and returns the new list; on any fetch failure it returns the cache unchanged.

Values:
- Owned IDs: `GET https://store.steampowered.com/dynamicstore/userdata/` → `{ rgOwnedApps: number[] }`. An empty `rgOwnedApps` while `signedIn()` is false means signed out.
- Names: `GET https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=<url-encoded JSON>` with `{"ids":[{"appid":N},...],"context":{"language":"english","country_code":"US"},"data_request":{"include_basic_info":true}}`, batches of at most 100 IDs. Keep items with `type === 0` (games) and a non-empty `name`; drop the rest.
- Names already in the cache are not looked up again.
- Cache JSON: `{ "version": 1, "fetchedAt": <ms>, "apps": [{ "appId": "620", "name": "Portal 2" }] }`.

- [ ] **Step 1: Write the failing tests**

```ts
it("refresh reads owned ids, looks up names, keeps games only, and caches", async () => {
  // fetchJson: userdata -> { rgOwnedApps: [620, 400, 1000] }; GetItems -> 620 game "Portal 2", 400 game "Portal", 1000 type 6 (DLC)
  expect(await lib.refresh()).toEqual([{ appId: "400", name: "Portal" }, { appId: "620", name: "Portal 2" }]);
  expect(JSON.parse(written!).apps).toHaveLength(2);
});
it("looks names up in batches of 100", async () => { /* 250 owned ids -> 3 GetItems calls, 100/100/50 ids */ });
it("does not look up names already cached", async () => { /* cache has 620; owned [620, 400] -> GetItems asked only for 400 */ });
it("expired session keeps the cache and reports disconnected", async () => {
  // signedIn() false, userdata -> { rgOwnedApps: [] }
  expect(await lib.connected()).toBe(false);
  expect(await lib.refresh()).toEqual(cachedApps);
});
it("offline uses the cache", async () => { /* fetchJson rejects -> refresh resolves to cache, no throw */ });
it("clear empties the cache", async () => { /* clear() -> writeCache called with apps: [] ; owned() -> [] */ });
```

- [ ] **Step 2: Run to verify they fail**
Run: `cd launcher && npx vitest run test/main/steam/web.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement `SteamWebLibrary` in `launcher/src/main/steam/web.ts`** (sort by name, `localeCompare`; ignore malformed responses as failures).
- [ ] **Step 4: Run to verify they pass** — same command, Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(steam): owned games from Steam's website, cached"`

---

### Task 2: Library merges owned-not-installed Steam games

**Files:**
- Modify: `launcher/src/main/steam/library.ts`
- Test: `launcher/test/main/steam/library.test.ts`

**Interfaces:**
- Consumes: `OwnedApp` (Task 1); existing `readInstalledGames(root, fs)`.
- Produces: `export function mergeOwned(installed: Game[], owned: OwnedApp[]): Game[]` — installed games first in their existing order, then owned games not installed (`installed: false`, art from the CDN URLs `library_600x900_2x.jpg` / `library_hero.jpg`, title from `name`), sorted by title; skips `SKIP_APPIDS`/`SKIP_NAME`; an app present in both appears once, as installed.
- Note: `readInstalledGames` keeps excluding manifests without the FullyInstalled bit (4), so a game mid-download stays "not installed" until done.

- [ ] **Step 1: Failing tests:** `mergeOwned puts installed first and adds the rest as not installed`; `an owned game that is installed appears once, installed`; `owned tools and runtimes are skipped` (appId 228980, name "Proton 9.0").
- [ ] **Step 2:** run `npx vitest run test/main/steam/library.test.ts` — FAIL.
- [ ] **Step 3:** implement `mergeOwned`.
- [ ] **Step 4:** run — PASS.
- [ ] **Step 5: Commit** `feat(steam): library includes owned games that are not installed`

---

### Task 3: Steam installer (manifest + one hidden restart, framed dialog fallback)

**Files:**
- Create: `launcher/src/main/steam/install.ts`
- Modify: `launcher/src/main/steam/client.ts` (add `restartHidden(): Promise<void>` = `steam -shutdown`, wait until not running (poll 1 s, give up after 30 s), then `startHidden()`; add `openInstallDialog(appId): void` = spawn `steam`, `["steam://install/" + appId]`)
- Test: `launcher/test/main/steam/install.test.ts`, `launcher/test/main/steam/client.test.ts`

**Interfaces:**
- Consumes: `SteamClient` (`state`, `restartHidden`, `openInstallDialog`), VDF parser.
- Produces:
  - `export function manifestText(appId: string, name: string): string` — exact content:
    ```
    "AppState"
    {
    	"appid"		"<appId>"
    	"Universe"		"1"
    	"name"		"<name>"
    	"StateFlags"		"1026"
    	"installdir"		"<installdir>"
    	"LastUpdated"		"0"
    	"SizeOnDisk"		"0"
    	"BytesToDownload"		"0"
    	"BytesDownloaded"		"0"
    	"AutoUpdateBehavior"		"0"
    	"AllowOtherDownloadsWhileRunning"		"0"
    }
    ```
    `installdir` = name with characters outside `[A-Za-z0-9 _.-]` removed, trimmed, falling back to `app<appId>`; `"` and `\` never reach the file.
  - `class SteamInstaller { constructor(d: { client: SteamClient; writeFile(path, text, mode): Promise<void>; exists(path): Promise<boolean>; progress(appId): Promise<{ started: boolean } | null>; sleep(ms): Promise<void>; showDialog(appId): Promise<void> }); install(appId: string, name: string, libraryDir: string): Promise<"queued" | "dialog" | "alreadyQueued"> }`
- Behavior: if `<libraryDir>/steamapps/appmanifest_<appId>.acf` exists → `"alreadyQueued"`, nothing written. Otherwise write the manifest (mode 0644). Installs requested within 5 s of each other share one `restartHidden()`. After the restart, poll `progress(appId)` every 2 s for up to 120 s; `started: true` → `"queued"`; otherwise `showDialog(appId)` (Task 5 wires it to the framed dialog) → `"dialog"`.

- [ ] **Step 1: Failing tests:** `manifestText matches the exact layout`; `installdir strips quotes, backslashes and slashes`; `writes the manifest and restarts Steam once`; `second install of the same game is a no-op`; `installs within 5 s share one restart`; `falls back to the dialog when no download starts in 120 s`; client: `restartHidden shuts Steam down, waits, and starts it hidden`.
- [ ] **Step 2:** run the two test files — FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run — PASS.
- [ ] **Step 5: Commit** `feat(steam): install from the launcher through the hidden client`

---

### Task 4: Steam download progress and free space

**Files:**
- Create: `launcher/src/main/downloads/steam.ts`, `launcher/src/main/downloads/drives.ts`
- Modify: `launcher/src/shared/types.ts`
- Test: `launcher/test/main/downloads/steam.test.ts`, `launcher/test/main/downloads/drives.test.ts`

**Interfaces:**
- Produces in `shared/types.ts`:
  - `type DownloadState = "queued" | "downloading" | "paused" | "done" | "failed"`
  - `interface DownloadItem { gameId: string; store: Store; title: string; state: DownloadState; bytesDone: number; bytesTotal: number | null; bytesPerSec: number | null }`
  - `interface Drive { path: string; label: string; freeBytes: number; totalBytes: number }`
  - `interface DownloadsSnapshot { items: DownloadItem[]; drives: Drive[] }`
- Produces: `class SteamDownloads { constructor(root: () => string | null, fs: FsApi, now: () => number); poll(): Promise<DownloadItem[]> }` — reads every `appmanifest_*.acf` in every library folder; an item is listed when `StateFlags` lacks bit 4 or has any of 2 (UpdateRequired), 256 (UpdateRunning), 512 (UpdatePaused), 1024 (UpdateStarted), 1048576 (Downloading). State: 512 → `paused`; 256 or 1024 or 1048576 → `downloading`; 2 alone → `queued`. Bytes from `BytesDownloaded` / `BytesToDownload` (`bytesTotal` null when 0). Speed from the change in `bytesDone` between polls (null on the first poll). A game listed in one poll and FullyInstalled (4, no other bits above) in the next becomes `done` and stays in the list for the rest of the session.
- Produces: `function drives(libraryDirs: string[], statfs: (p: string) => Promise<{ bavail: bigint|number; bsize: bigint|number; blocks: bigint|number }>): Promise<Drive[]>` — one entry per distinct filesystem; label "Internal storage" unless the path is under `/run/media/`, then "SD card or drive (<last path part>)".

- [ ] **Step 1: Failing tests:** `flags 1026 with bytes reads as downloading with progress`; `flags 514 is paused`; `flags 6 is queued`; `speed comes from the change between polls`; `a finished download becomes done and stays listed`; `fully installed games that never downloaded are not listed`; drives: `labels internal storage and SD cards`; `two folders on one filesystem give one drive`.
- [ ] **Step 2:** run — FAIL.
- [ ] **Step 3:** implement (use `Number()` on bigint fields).
- [ ] **Step 4:** run — PASS.
- [ ] **Step 5: Commit** `feat(downloads): Steam download progress and free space`

---

### Task 5: Steam web sign-in window and framed install dialog

**Files:**
- Modify: `launcher/src/main/session/controller.ts`
- Test: `launcher/test/main/controller.test.ts`

**Interfaces:**
- Consumes: `Gamescope.focusWindow/clearFocusWindow/focusLauncher/findWindowByClass`, `SteamClient.openInstallDialog`.
- Produces on `SessionController`:
  - `connectSteamLibrary(openWindow: () => Promise<{ windowId: number; done: Promise<boolean>; close(): void }>): Promise<boolean>` — only from `home`; focuses the window with `focusWindow(windowId)`; keeps InputPlumber in mode `all` (the page needs no controller input; the QR code is scanned with the phone); Guide or Back cancels (closes the window); on finish or cancel, `clearFocusWindow()` then `focusLauncher()`; resolves `true` when `done` resolved true.
  - `showSteamInstallDialog(appId: string): Promise<void>` — same framing as `connectSteam` (find Steam's window by class, `focusWindow`, InputPlumber mode `pass`, Guide cancels), opened by `openInstallDialog(appId)`; returns to the launcher when the app's manifest exists or after 3 minutes or on Guide.
  - While either is open, renderer input is ignored (same rule as Steam sign-in: `connectingRef`).

- [ ] **Step 1: Failing tests:** `connectSteamLibrary focuses the web window and restores the launcher`; `Guide cancels the web sign-in and closes the window`; `connectSteamLibrary does nothing in game`; `showSteamInstallDialog frames Steam's dialog and returns by itself when the manifest appears`.
- [ ] **Step 2:** run `npx vitest run test/main/controller.test.ts` — FAIL.
- [ ] **Step 3:** implement, sharing the framing code with `connectSteam` rather than copying it.
- [ ] **Step 4:** run — PASS.
- [ ] **Step 5: Commit** `feat(steam): framed Steam web sign-in and install dialog`

---

### Task 6: Wiring, IPC and the sign-in window

**Files:**
- Modify: `launcher/src/shared/types.ts` (IPC + `AtriumApi`), `launcher/src/main/wire.ts`, `launcher/src/main/preload.ts`, `launcher/src/main/main.ts`
- Create: `launcher/src/main/steam/webWindow.ts`
- Test: `launcher/test/main/wire.test.ts`

**Interfaces:**
- New `AtriumApi` methods and `IPC` channels (names = method names):
  - `steamLibraryState(): Promise<{ connected: boolean; lastSync: number | null }>`
  - `connectSteamLibrary(): Promise<boolean>`
  - `disconnectSteamLibrary(): Promise<void>` — clears the `persist:steam-web` partition's storage and the owned cache
  - `install(gameId: string): Promise<"queued" | "dialog" | "alreadyQueued">`
  - `downloads(): Promise<DownloadsSnapshot>`
- `library()` now returns `mergeOwned(installed, owned)`; after the first `library()` call of a session and every 30 minutes, the main process runs `refresh()` in the background.
- `webWindow.ts`: `openSteamWebSignIn(): Promise<{ windowId; done; close }>` — a frameless full-screen `BrowserWindow` with `partition: "persist:steam-web"`, `contextIsolation: true`, `nodeIntegration: false`, no preload, loading `https://store.steampowered.com/login/` (Steam's page offers the QR code); `done` resolves true once a `steamLoginSecure` cookie exists for `store.steampowered.com` (checked every second), false when the window closes first. Navigation outside `*.steampowered.com` and `*.steamcommunity.com` is blocked. `windowId` = `getNativeWindowHandle().readUInt32LE(0)`.
- Install location: the library folder from `libraryfolders.vdf` with the most free space among internal ones; SD cards are used only when no internal folder exists (a picker comes with Settings → Storage in phase 2).

- [ ] **Step 1: Failing tests (wire.test.ts):** `registers the new channels`; `library includes cached owned games`; `install looks the game up and calls the installer`; `downloads returns Steam items and drives`; `disconnectSteamLibrary clears the session and the cache`.
- [ ] **Step 2:** run — FAIL.
- [ ] **Step 3:** implement; `webWindow.ts` has no unit test (Electron window) and is covered by the owner's checklist (Task 9).
- [ ] **Step 4:** run `npm test` — PASS.
- [ ] **Step 5: Commit** `feat: wire the Steam library, installs and downloads into the launcher`

---

### Task 7: Library filters, not-installed games, Install on the game page

**Files:**
- Modify: `launcher/src/renderer/views/Library.tsx`, `launcher/src/renderer/views/GamePage.tsx`, `launcher/src/renderer/components/GameCard.tsx`, `launcher/src/renderer/components/EmptyLibrary.tsx`, `launcher/src/renderer/views/Settings.tsx`, `launcher/src/renderer/App.tsx`, `launcher/src/renderer/styles.css`
- Test: `launcher/test/renderer/App.test.tsx` (and a new `launcher/test/renderer/Library.test.tsx`)

**Interfaces:**
- Library: a filter row under the title with **All · Installed · Not installed** (focusable chips; default All); counts update; search still works.
- `GameCard`: not-installed games show a "Not installed" tag and dimmed art; every card's `<img>` uses `loading="lazy"`.
- `GamePage`: installed → **Play**; not installed → **Install** (calls `install`, then shows "Queued — see Downloads"); downloading (from the downloads snapshot) → "Downloading 42%" and a **View downloads** button that switches to the Downloads tab.
- `EmptyLibrary` / library header: when Steam is signed in but the library is not connected, a **See all your Steam games** button → `connectSteamLibrary()`, then reload the library.
- Settings → a **Steam library** row: "Connected" with **Disconnect**, or "Not connected" with **Connect**; last sync time.
- While the web sign-in or the install dialog is open, the renderer ignores input (extend the existing `connectingRef` guard).

- [ ] **Step 1: Failing tests:** `filter chips show all, installed and not installed`; `cards load art lazily`; `not installed game page shows Install and queues it`; `a downloading game shows its progress and a link to Downloads`; `see all your Steam games connects the library and reloads`; `settings shows the Steam library row and disconnects`.
- [ ] **Step 2:** run `npx vitest run test/renderer` — FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run — PASS.
- [ ] **Step 5: Commit** `feat(ui): full Steam library with filters and Install`

---

### Task 8: Downloads tab

**Files:**
- Create: `launcher/src/renderer/views/Downloads.tsx`
- Modify: `launcher/src/renderer/views/TopBar.tsx` (`TABS = ["Home", "Library", "Downloads", "Settings"]`), `launcher/src/renderer/App.tsx`, `launcher/src/renderer/styles.css`
- Test: `launcher/test/renderer/Downloads.test.tsx`, `launcher/test/renderer/App.test.tsx`

**Interfaces:**
- Consumes: `api.downloads()` (Task 6), polled every 1 s only while the tab is visible.
- Shows: the active download on top (title, art, progress bar, `12.3 GB of 40.1 GB`, speed `24 MB/s`, time left when speed > 0); below it queued and paused items; then "Finished" items from this session; then free space per drive (`Internal storage — 312 GB free of 476 GB`).
- Steam items carry the note "Steam manages this download" and no pause/cancel controls (spec: best effort; Steam offers no supported control).
- Empty state: "No downloads right now." plus free space.

- [ ] **Step 1: Failing tests:** `downloads tab appears between Library and Settings`; `shows progress, size and speed for the active download`; `shows free space per drive`; `polls only while visible`; `empty state`.
- [ ] **Step 2:** run — FAIL.
- [ ] **Step 3:** implement (formatting helpers in `renderer/format.ts`, binary units GB = 1024³ to match what Steam shows).
- [ ] **Step 4:** run — PASS.
- [ ] **Step 5: Commit** `feat(ui): Downloads tab`

---

### Task 9: Owner checklist on the Deck

**Files:**
- Create: `docs/testing/phase3-steam-library-acceptance.md`

Checklist items, each with what to do and what should happen:
1. Settings → Steam library → Connect: Steam's page appears full-screen with a QR code; scanning it with the Steam phone app closes the page and returns to the launcher; the library fills with owned games.
2. Back/Guide on that page cancels and returns to the launcher.
3. Library filters show the right counts; Not installed games are tagged.
4. Install a small game: no Steam window appears (or, if it does, only right after pressing Install, and it goes away by itself); the Downloads tab shows progress and speed; when done, the game becomes Playable.
5. Install two games quickly: Steam restarts once; both appear in Downloads.
6. Turn Wi-Fi off, restart the launcher: the owned list still shows.
7. Settings → Disconnect: owned-not-installed games disappear; installed games stay.
8. Record which install path shipped on the Deck (silent or dialog) in the checklist.

- [ ] **Step 1:** write the checklist.
- [ ] **Step 2: Commit** `docs: owner checklist for the Steam library and Downloads`

## Final checks

- Run: `cd launcher && npm test` — Expected: typecheck clean, all tests pass.
- Run: `tests/run-local.sh` — Expected: all checks pass.
