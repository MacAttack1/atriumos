# AtriumOS Phase 2 — Launcher Core + Steam Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Phase 1 placeholder with the real AtriumOS launcher. It's a clean, modern, controller-first Electron app running full-screen in gamescope. It shows installed Steam games, launches them through a hidden Steam client, comes back over a running game when you press Home, and has a Quick Menu. It also adds **OS updates from GitHub**: the device checks for and downloads new AtriumOS versions in the background, shows what changed, and applies them on the next restart, so nobody has to reinstall.

**Architecture:** An Electron app in `launcher/`.
- The **renderer** (React + TypeScript, built with Vite) is the UI.
- The **main process** (TypeScript, Node) owns everything outside the UI:
  - Steam library reading and launching
  - gamescope window properties (set with `xprop`)
  - InputPlumber input over system D-Bus (`dbus-next`)
  - system controls (brightness, volume, Wi-Fi, power profile)
- The two talk over a typed IPC bridge (`preload`).
- The image build compiles the app in a Node stage and copies it to `/usr/lib/atrium/launcher`.
- A watchdog in the gaming session catches a frozen gamescope, which Phase 1 deferred.

**Tech Stack:** Electron 45, React 19, TypeScript 5, Vite, Vitest + React Testing Library (jsdom), dbus-next, electron-builder (`dir` target), xprop, Steam (RPM Fusion), bats for session scripts.

**Spec:** `docs/specs/2026-12-15-atriumos-design.md` (§7.1 boot/sessions, §7.2 controls, §7.3 UI, §7.4 Steam, §8 phase 2)

**Reference (read, don't copy code):** ShadowBlip OpenGamepadUI (GPL-3.0). Its gamescope atoms, InputPlumber D-Bus use and Steam launch arguments informed the decisions below.

## Global Constraints

- Controller-first everywhere: D-pad/stick move, A select, B back, bumpers switch tabs. Home (Steam button) opens Home or Library from anywhere, including over a running game. "…" opens the Quick Menu.
- Look: dark by default, one accent color (default `#5E9CFF`), generous spacing, large game artwork, smooth motion. **Not retro.** Top nav: Home · Library · Settings in this phase (Stores, Emulation and Downloads arrive in Plans 3–5), with clock, Wi-Fi and battery at top right.
- Steam stays installed and runs hidden (`steam -silent`). Its UI shows only for the one-time sign-in that the user starts from Settings. AtriumOS never asks for or stores store passwords.
- AtriumOS owns the controller through InputPlumber intercept mode. Steam never receives Home or "…".
- Gamescope reserved IDs: overlay app ID **769**. Properties: `STEAM_GAME`, `STEAM_INPUT_FOCUS`, `STEAM_OVERLAY` (on the launcher window); `GAMESCOPECTRL_BASELAYER_APPID`, `GAMESCOPECTRL_BASELAYER_WINDOW`, `GAMESCOPE_FOCUSABLE_APPS`, `GAMESCOPE_FOCUSABLE_WINDOWS` (on the root window).
- InputPlumber: service `org.shadowblip.InputPlumber`. Composite devices are `/org/shadowblip/InputPlumber/CompositeDevice<N>` with interface `org.shadowblip.Input.CompositeDevice` (property `InterceptMode`: 0 none, 1 pass, 2 all; method `SetInterceptActivation(as triggers, s target)`; property `DBusDevices`). Their D-Bus targets have interface `org.shadowblip.Input.DBusDevice` and signal `InputEvent(s event, d value)`. Event names include `ui_up/down/left/right`, `ui_accept`, `ui_back`, `ui_guide`, `ui_quick`, `ui_quick2`, `ui_l1`, `ui_r1`, `ui_action`, `ui_context`.
- **Updates never reboot on their own.** New versions download in the background (`bootc upgrade`, no `--apply`) and apply on the next restart, which the user chooses. Fedora's `bootc-fetch-apply-updates.timer` runs `bootc upgrade --apply` and reboots, so it is masked.
- Images carry labels `org.opencontainers.image.version=<YYYYMMDD>.<short-sha>` and `org.opencontainers.image.revision=<full-sha>`; bootc shows the version.
- Public README stays neutral (no emulator or console-maker names).
- GPL-3.0.

## Review Focus

1. **No Steam installed / Steam never signed in / Steam library folder on an SD card that's missing:** the launcher still starts, shows an empty Library with a "Connect Steam" action, and never crashes on missing files. → tests in Tasks 3 and 4.
2. **Malformed or partial `appmanifest_*.acf` (download in progress, `StateFlags` not fully installed):** skipped, not shown as playable. → Task 3 test.
3. **InputPlumber not running (desktop PC, VM, keyboard user):** the launcher falls back to the browser Gamepad API and keyboard, with no double input when both exist. → Task 6 test.
4. **Game exits or crashes while the overlay is closed:** the launcher returns to Home automatically and resets intercept mode to ALL. A game whose window never appears does not leave the user stuck: after 90 s with no game window, the launcher shows Home again. → Task 8 test.
5. **gamescope hangs (frozen, not crashed):** the watchdog kills it after 3 missed checks, so the Phase 1 crash fallback can take over. → Task 10 test.
6. **Update check while offline, or while the GitHub packages are private:** Settings shows "Couldn't check for updates" with the reason, never a spinner forever or a crash. A download interrupted mid-way leaves the running system untouched and can be retried. → Task 11 test.

## File Structure

```
launcher/
  package.json, tsconfig.json, tsconfig.node.json, vite.config.ts, vitest.config.ts, electron-builder.yml
  src/shared/types.ts            Game, SystemStatus, LauncherState, IPC channel names
  src/main/main.ts               app bootstrap, BrowserWindow, wires services
  src/main/preload.ts            contextBridge → window.atrium (typed API)
  src/main/exec.ts               run(cmd, args) → {code, stdout}; injectable
  src/main/steam/vdf.ts          text VDF parser
  src/main/steam/library.ts      steam root, library folders, installed games
  src/main/steam/client.ts       sign-in state, hidden start, launch args, close game
  src/main/gamescope/gamescope.ts  xprop-based gamescope control
  src/main/input/inputplumber.ts   D-Bus intercept + events → InputAction
  src/main/session/controller.ts   state machine: home | launching | in-game | overlay
  src/main/system/system.ts        brightness, volume, wifi, bluetooth, battery, power profile
  src/renderer/index.html, main.tsx, App.tsx, styles.css
  src/renderer/nav/focus.ts      spatial focus model (rows × items)
  src/renderer/input/useInput.ts merges IPC input + Gamepad API + keyboard
  src/renderer/views/Home.tsx, Library.tsx, GamePage.tsx, Settings.tsx, QuickMenu.tsx, TopBar.tsx
  test/…                         mirrors src/
system_files/usr/bin/atrium-launcher            replaced: runs the Electron app
system_files/usr/bin/atrium-gaming-session      gamescope gets -e; starts watchdog
system_files/usr/libexec/atrium/gamescope-watchdog
system_files/usr/libexec/atrium/update-root      root helper: status | check | download (pkexec)
system_files/usr/bin/atrium-update               user-facing wrapper → pkexec update-root
system_files/usr/share/polkit-1/actions/org.atriumos.update.policy
system_files/usr/lib/systemd/system/atrium-update.{service,timer}
launcher/src/main/updates/updates.ts             status, check, download, changelog
build_files/build.sh                            + steam, xprop, brightnessctl
Containerfile                                   + node build stage for launcher/
```

---

### Task 1: Launcher project scaffold and build into the image

**Files:**
- Create: everything under `launcher/` listed above except the services and views; `launcher/src/main/main.ts` with a window only.
- Modify: `Containerfile` (add stage `FROM docker.io/library/node:22 AS launcher`, run `npm ci && npm test && npm run build`, `COPY --from=launcher /app/dist/linux-unpacked /usr/lib/atrium/launcher`), `system_files/usr/bin/atrium-launcher`, `tests/smoke.sh`, `tests/run-local.sh` (run `npm --prefix launcher ci && npm --prefix launcher test` when `launcher/` exists), `.gitignore` (`launcher/node_modules`, `launcher/dist`, `launcher/out`).
- Delete: `system_files/usr/lib/atrium/placeholder/`, `tests/placeholder/`, and the matching smoke checks.

**Interfaces:**
- Produces:
  - npm scripts `test` (vitest run), `build` (vite build renderer, tsc main/preload, then electron-builder `--linux dir`) and `dev`.
  - Executable `/usr/lib/atrium/launcher/atrium-launcher`.
  - `/usr/bin/atrium-launcher` execs it with `--ozone-platform=x11 --enable-features=UseOzonePlatform "$@"`.
  - `chrome-sandbox` set to mode 4755 owned by root in `build.sh`.

- [ ] **Step 1: Write failing checks.**
  - Smoke checks:
    - root mode: `launcher/package.json` exists; `Containerfile` has `AS launcher` and copies `linux-unpacked`; there is no placeholder directory.
    - image mode: `/usr/lib/atrium/launcher/atrium-launcher` is executable; `chrome-sandbox` is setuid root.
  - Vitest `test/smoke.test.ts`: `expect(APP_NAME).toBe("AtriumOS")`, imported from `src/shared/types.ts`.
- [ ] **Step 2:** Run `tests/run-local.sh`. Expected: FAIL (no launcher).
- [ ] **Step 3: Implement the scaffold.**
  - `main.ts`: a frameless, fullscreen `BrowserWindow` with background `#0E1014`, `contextIsolation: true`, `sandbox: true` and `preload`, loading the renderer.
  - Renderer shows "AtriumOS".
  - `electron-builder.yml`: `appId: os.atrium.launcher`, `productName: atrium-launcher`, linux target `dir`.
- [ ] **Step 4:** Run `tests/run-local.sh`. Expected: `ALL LOCAL CHECKS PASSED`.
- [ ] **Step 5:** Push the branch. CI image builds are green with the in-image smoke test passing.
- [ ] **Step 6:** Commit `"launcher: electron scaffold built into the image; remove placeholder"`.

### Task 2: Shared types and IPC bridge

**Files:** Create `launcher/src/shared/types.ts`, `launcher/src/main/preload.ts`, `launcher/src/main/exec.ts`. Test: `launcher/test/main/exec.test.ts`.

**Interfaces (produces; used by every later task):**
```ts
export const APP_NAME = "AtriumOS";
export type Store = "steam";                      // more stores in Plan 3
export interface GameArt { portrait: string; hero: string; logo?: string }
export interface Game { id: string /* "steam:620" */; store: Store; appId: string; title: string;
  installed: boolean; sizeBytes?: number; lastPlayed?: number /* unix s */; art: GameArt }
export type InputAction = "up"|"down"|"left"|"right"|"accept"|"back"|"home"|"quick"|"tabPrev"|"tabNext"|"action"|"context";
export type SessionState = { kind: "home" } | { kind: "launching"; gameId: string; since: number }
  | { kind: "inGame"; gameId: string } | { kind: "overlay"; gameId: string };
export interface SystemStatus { batteryPercent: number|null; charging: boolean; wifiConnected: boolean;
  wifiSsid: string|null; brightness: number|null /* 0-100 */; volume: number|null /* 0-100 */;
  muted: boolean; bluetoothOn: boolean|null; powerProfile: "power-saver"|"balanced"|"performance"|null }
export interface SteamState { installed: boolean; signedIn: boolean; running: boolean }
export interface AtriumApi {
  library(): Promise<Game[]>; launch(gameId: string): Promise<void>; closeGame(): Promise<void>;
  steamState(): Promise<SteamState>; connectSteam(): Promise<void>;
  system(): Promise<SystemStatus>; setBrightness(v: number): Promise<void>; setVolume(v: number): Promise<void>;
  setMuted(m: boolean): Promise<void>; setWifi(on: boolean): Promise<void>; setBluetooth(on: boolean): Promise<void>;
  setPowerProfile(p: NonNullable<SystemStatus["powerProfile"]>): Promise<void>;
  power(action: "sleep"|"restart"|"shutdown"|"desktop"): Promise<void>;
  onInput(cb: (a: InputAction) => void): () => void; onSession(cb: (s: SessionState) => void): () => void;
}
export const IPC = { library:"library", launch:"launch", closeGame:"closeGame", steamState:"steamState",
  connectSteam:"connectSteam", system:"system", setBrightness:"setBrightness", setVolume:"setVolume",
  setMuted:"setMuted", setWifi:"setWifi", setBluetooth:"setBluetooth", setPowerProfile:"setPowerProfile",
  power:"power", input:"input", session:"session" } as const;
```
`exec.ts`: `export type Runner = (cmd: string, args: string[], opts?: {timeoutMs?: number}) => Promise<{code: number; stdout: string; stderr: string}>` and `export const run: Runner`. It uses `execFile` with no shell. A timeout gives `code: 124`.

- [ ] **Step 1: Failing tests:**
  - `run("echo", ["hi"])` gives `{code:0, stdout:"hi\n"}`.
  - `run("sleep", ["5"], {timeoutMs:100})` gives `code` 124.
  - `run("false", [])` gives `code` 1.
- [ ] **Step 2:** `npm --prefix launcher test`. Expected: FAIL.
- [ ] **Step 3:** Implement `types.ts`, `exec.ts`, and `preload.ts`. The preload exposes `window.atrium: AtriumApi` through `ipcRenderer.invoke` / `on`, and add a `declare global` for `window.atrium`.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `"launcher: shared types, IPC bridge, exec runner"`.

### Task 3: Steam library (VDF + installed games)

**Files:** Create `launcher/src/main/steam/vdf.ts`, `launcher/src/main/steam/library.ts`. Tests: `launcher/test/main/steam/vdf.test.ts`, `library.test.ts`, fixtures in `launcher/test/fixtures/steam/`.

**Interfaces:**
- `parseVdf(text: string): VdfObject`, where `type VdfObject = { [key: string]: string | VdfObject }`. Keys are case-preserved; `vdfGet(obj, key)` does case-insensitive lookup.
- `findSteamRoot(home: string, exists: (p: string) => boolean): string | null` checks, in order, `~/.local/share/Steam`, `~/.steam/steam`, `~/.var/app/com.valvesoftware.Steam/.local/share/Steam`.
- `readInstalledGames(steamRoot: string, fsApi?: FsApi): Promise<Game[]>`:
  - reads `steamapps/libraryfolders.vdf` (falling back to `<root>/steamapps` alone)
  - reads every `appmanifest_*.acf` in each folder's `steamapps/`
  - includes a game only when `(StateFlags & 4) !== 0` (fully installed)
  - skips Proton, Steam Linux Runtime and Steamworks Common redistributables: `appid` in `{228980, 1070560, 1391110, 1628350, 1493710, 2180100, 2805730, 3658110}` or name matching `/^(Proton|Steam Linux Runtime|Steamworks Common)/`
  - sets `sizeBytes` from `SizeOnDisk` and `lastPlayed` from `LastPlayed`
  - sorts by `lastPlayed` descending, then title
  - Art: `portrait` = first existing of `appcache/librarycache/<appid>/library_600x900.jpg` or `appcache/librarycache/<appid>/*/library_600x900.jpg` (as `file://`). Otherwise `https://cdn.cloudflare.steamstatic.com/steam/apps/<appid>/library_600x900_2x.jpg`. `hero` is likewise `library_hero.jpg`, else the CDN `library_hero.jpg`.

- [ ] **Step 1: Failing tests:**
  - `vdf`: parses nested objects, quoted keys with spaces, escaped quotes `\"`, and `//` comments. Mixed-case lookup via `vdfGet`. Unterminated input throws `VdfError`.
  - `library`:
    - fixture with two library folders (one on `/run/media/sd`): returns 3 installed games, sorted by `lastPlayed`
    - an app with `StateFlags "1026"` (updating, not 4) is skipped
    - the Proton fixture is skipped
    - a corrupt `.acf` is skipped and the others are still returned
    - a missing second library folder is ignored
    - `findSteamRoot` returns `null` when none exist
    - art falls back to the CDN when there is no cache
- [ ] **Step 2:** Tests FAIL.
- [ ] **Step 3:** Implement. The parser is a small tokenizer: quoted strings, `{`, `}`, and comments.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `"launcher: read installed Steam games"`.

### Task 4: Steam client (hidden start, sign-in, launch, close)

**Files:** Create `launcher/src/main/steam/client.ts`. Test: `launcher/test/main/steam/client.test.ts`. Modify `build_files/build.sh` (install `steam` from RPM Fusion nonfree, enabling it if the base lacks it) and `tests/smoke.sh` (`rpm -q steam` in image mode).

**Interfaces:**
- `class SteamClient { constructor(opts: { steamRoot: string|null; run: Runner; spawnDetached: (cmd: string, args: string[], env?: Record<string,string>) => void; procRoot?: string /* default "/proc" */ }) }`
  - `state(): Promise<SteamState>`:
    - `installed` = `which steam` exits 0
    - `signedIn` = `config/loginusers.vdf` has at least one user
    - `running` = some `/proc/*/comm` equals `steam`
  - `startHidden(): void` spawns `steam -silent` only when installed, signed in and not already running.
  - `connect(): void` spawns `steam` (visible) for the one-time sign-in.
  - `launchArgs(appId: string): string[]` returns `["-silent", "steam://rungameid/" + appId]`.
  - `launch(appId)` spawns `steam` with `launchArgs`.
  - `runningGamePids(appId: string): Promise<number[]>` scans `/proc/*/environ` for `SteamGameId=<appId>` (NUL-separated). Unreadable entries are skipped.
  - `closeGame(appId)` sends SIGTERM to those PIDs, then SIGKILL after 5 s to any still alive.

- [ ] **Step 1: Failing tests (fake `procRoot` dir, fake runner, fake spawn):**
  - `launchArgs("620")` equals `["-silent","steam://rungameid/620"]`.
  - `startHidden` does not spawn when not signed in.
  - `startHidden` does not spawn when already running.
  - `startHidden` spawns `steam -silent` when installed, signed in and not running.
  - `runningGamePids("620")` finds 2 PIDs among 4 fake procs and ignores one with an unreadable environ.
  - `state()` reports `installed:false` when `which` exits 1.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement. Add the steam package and its smoke check.
- [ ] **Step 4:** Tests pass. `tests/run-local.sh` passes.
- [ ] **Step 5:** Commit `"launcher: hidden Steam client, launch and close"`.

### Task 5: gamescope control

**Files:** Create `launcher/src/main/gamescope/gamescope.ts`. Test: `launcher/test/main/gamescope.test.ts`. Modify `build_files/build.sh` (install `xprop`) and smoke.

**Interfaces:**
- `export const OVERLAY_APP_ID = 769;`
- `class Gamescope { constructor(run: Runner, display?: string) }`. All calls run `xprop` with `-display` when given.
  - `init(windowId: number)` sets `STEAM_GAME=769` and `STEAM_INPUT_FOCUS=1` on the window, and root `GAMESCOPECTRL_BASELAYER_APPID=769`.
  - `showOverlay(windowId, on: boolean)` sets `STEAM_OVERLAY` to 1 or 0 and `STEAM_INPUT_FOCUS` to 1 or 0.
  - `focusApp(appId: number)` sets root `GAMESCOPECTRL_BASELAYER_APPID=<appId>,769`.
  - `focusLauncher()` sets root `GAMESCOPECTRL_BASELAYER_APPID=769`.
  - `focusWindow(windowId)` sets root `GAMESCOPECTRL_BASELAYER_WINDOW`; `clearFocusWindow()` removes it with `-remove`.
  - `focusableApps(): Promise<number[]>` reads root `GAMESCOPE_FOCUSABLE_APPS` and parses `NAME(CARDINAL) = 1, 2`. It returns `[]` when the property is unset or xprop fails.
  - `findWindowByClass(cls: string): Promise<number|null>` reads `GAMESCOPE_FOCUSABLE_WINDOWS`, then the `WM_CLASS` of each.
- Set command shape: `["-id", String(id), "-f", ATOM, "32c", "-set", ATOM, values.join(",")]`; root uses `-root` instead of `-id`.
- `windowId` comes from `BrowserWindow.getNativeWindowHandle().readUInt32LE(0)` in `main.ts`.

- [ ] **Step 1: Failing tests (recording fake runner):**
  - `init(0x400001)` issues exactly the 3 commands above, in order, with `32c`.
  - `focusApp(620)` sets `620,769`.
  - `focusableApps()` parses `GAMESCOPE_FOCUSABLE_APPS(CARDINAL) = 769, 620` to `[769, 620]`.
  - `focusableApps()` returns `[]` for `GAMESCOPE_FOCUSABLE_APPS:  not found.` and for exit code 1.
  - `findWindowByClass("steam")` returns the matching id.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `"launcher: gamescope control via xprop"`.

### Task 6: Input — InputPlumber intercept with Gamepad/keyboard fallback

**Files:**
- Create `launcher/src/main/input/inputplumber.ts`, `launcher/src/renderer/input/useInput.ts`.
- Tests: `launcher/test/main/inputplumber.test.ts`, `launcher/test/renderer/useInput.test.tsx`.
- Add dependency `dbus-next`.

**Interfaces:**
- `mapEvent(event: string, value: number): InputAction | null`. It fires on press only (`value === 1`). Mapping:
  - `ui_up|ui_down|ui_left|ui_right` → `up|down|left|right`
  - `ui_accept` → `accept`, `ui_back` → `back`
  - `ui_guide` → `home`
  - `ui_quick|ui_quick2` → `quick`
  - `ui_l1` → `tabPrev`, `ui_r1` → `tabNext`
  - `ui_action` → `action`, `ui_context` → `context`
  - everything else → `null`
- `class InputPlumber { constructor(bus: BusLike) }`. `BusLike` is the minimal subset of dbus-next used: `getProxyObject`.
  - `connect(): Promise<boolean>` returns false if the service is absent.
  - `devices(): Promise<string[]>` lists `/org/shadowblip/InputPlumber/CompositeDevice*` children via introspection of `/org/shadowblip/InputPlumber`.
  - `setMode(mode: "all" | "pass")` sets `InterceptMode` 2 or 1 on every device. For pass, it first calls `SetInterceptActivation(["Gamepad:Button:Guide"], "Gamepad:Button:Guide")`.
  - `onAction(cb)` subscribes to `InputEvent` on every device's `DBusDevices` targets.
  - **Quick-access chord:** `ui_guide` followed by `ui_accept` within 150 ms is emitted as `quick` instead of `home`+`accept`. Steam-style profiles send "…" as Home+A.
- `useInput(handler)` merges three sources:
  1. `window.atrium.onInput`
  2. `navigator.getGamepads()` polling (standard mapping: 0 A, 1 B, 4 LB, 5 RB, 12–15 D-pad, 16 Home, 8 Back/View → `quick`; left stick with 0.5 deadzone and 220 ms repeat)
  3. keyboard: arrows, Enter, Escape/Backspace, Home → `home`, `Q` → `quick`, `[`/`]` → tabs

  The Gamepad API is ignored while IPC input has arrived in the last 2 s, so there's no double input.

- [ ] **Step 1: Failing tests:**
  - `mapEvent` table, including release `value 0` → `null`.
  - Chord: guide then accept 100 ms apart gives a single `quick`; 300 ms apart gives `home`, `accept`.
  - `setMode("pass")` calls `SetInterceptActivation` before setting `InterceptMode=1` on 2 fake devices.
  - `connect()` resolves false when `getProxyObject` rejects.
  - `useInput`:
    - keyboard ArrowDown gives `down`
    - a fake gamepad with button 0 pressed gives one `accept` (not repeated while held)
    - with recent IPC input, the gamepad is ignored
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement. Use fake timers in the tests.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `"launcher: InputPlumber intercept input with gamepad/keyboard fallback"`.

### Task 7: System controls and status

**Files:** Create `launcher/src/main/system/system.ts`. Test: `launcher/test/main/system.test.ts`. Modify `build_files/build.sh` (install `brightnessctl`; `wireplumber`/`wpctl`, `NetworkManager`/`nmcli`, `power-profiles-daemon` and `bluez` are expected from the base, so verify with smoke `rpm -q`).

**Interfaces:**
- `class SystemControls { constructor(run: Runner, sysRoot = "/sys") }`.
- `status(): Promise<SystemStatus>`. Each source is independent; a failure gives `null` for that field, never a throw.
  - battery: first `/sys/class/power_supply/*` with `type == Battery` → `capacity`, `status == Charging`
  - wifi: `nmcli -t -f ACTIVE,SSID dev wifi`, line starting `yes:`
  - brightness: `brightnessctl -m` → 4th CSV field percentage
  - volume: `wpctl get-volume @DEFAULT_AUDIO_SINK@` → `Volume: 0.45 [MUTED]`
  - bluetooth: `bluetoothctl show` → `Powered: yes`
  - power profile: `powerprofilesctl get`
- Setters:
  - `setBrightness(v)` → `brightnessctl set <v>%`, clamped to 5..100
  - `setVolume(v)` → `wpctl set-volume @DEFAULT_AUDIO_SINK@ <v/100>`, clamped 0..1
  - `setMuted` → `wpctl set-mute … 1|0`
  - `setWifi` → `nmcli radio wifi on|off`
  - `setBluetooth` → `bluetoothctl power on|off`
  - `setPowerProfile` → `powerprofilesctl set <p>`
  - `power("sleep"|"restart"|"shutdown")` → `systemctl suspend|reboot|poweroff`
  - `power("desktop")` → `atrium-session-select desktop`

- [ ] **Step 1: Failing tests (fake runner + temp sysRoot):**
  - parses each command's sample output into the fields
  - `brightnessctl` missing gives `brightness:null` while the other fields stay filled
  - `setBrightness(1)` sends `5%`
  - `setVolume(150)` sends `1`
  - `power("desktop")` runs `atrium-session-select desktop`
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `"launcher: system status and quick controls"`.

### Task 8: Session controller (home ↔ game ↔ overlay)

**Files:** Create `launcher/src/main/session/controller.ts`. Test: `launcher/test/main/controller.test.ts`. Modify `launcher/src/main/main.ts` to wire everything together: create the services, register IPC handlers, forward input and session events, call `steam.startHidden()` after the window is ready, and set InputPlumber to `all` at start.

**Interfaces:**
- `class SessionController { constructor(deps: { gamescope: Gamescope; input: InputPlumber|null; steam: SteamClient; windowId: number; now: () => number; emit: (s: SessionState) => void; pollMs?: number /*1000*/; launchTimeoutMs?: number /*90000*/ }) }`.
- `state` starts at `home`.
- `launch(game: Game)`:
  - state → `launching`
  - `steam.launch(game.appId)`
  - `input.setMode("pass")`, `gamescope.showOverlay(win,false)`, `gamescope.focusApp(appId)`
  - when `focusableApps()` contains the appId, state → `inGame`
- `onInput(a)`:
  - `home` in `inGame` → `overlay`: `input.setMode("all")`, `showOverlay(win,true)`
  - `home` or `back` in `overlay` → `inGame`: `setMode("pass")`, `showOverlay(false)`
- `tick()` (called every `pollMs`):
  - In `inGame` or `overlay`, if the appId is no longer in `focusableApps()`, the game ended: state → `home`, `focusLauncher()`, `showOverlay(win,false)`, `setMode("all")`.
  - In `launching` past `launchTimeoutMs` with no window, the same reset to `home`.
- `closeGame()`: `steam.closeGame(appId)`, then the same reset to `home`.

- [ ] **Step 1: Failing tests (fakes for all deps):**
  - launch → `launching`, then `inGame` once `focusableApps` includes 620
  - home → `overlay` with `STEAM_OVERLAY` 1 and mode `all`
  - back → `inGame` with mode `pass`
  - app disappears → `home` and `focusLauncher` called
  - launch timeout → `home`
  - `input` null (no InputPlumber) still works
  - every emitted state is sent to `emit`
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement and wire into `main.ts`.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `"launcher: session controller for launching, overlay and return"`.

### Task 9: UI — Home, Library, Game page, Settings, Quick Menu, Top bar

**REQUIRED SUB-SKILL:** load `frontend-design:frontend-design` before writing views. Direction: calm, premium, console-grade. Dark `#0E1014` base, a single accent (default `#5E9CFF`), large artwork, 150–200 ms ease-out motion, a focus ring that is unmistakable from 2 m away (accent outline plus a slight scale of 1.04). Nothing retro.

**Files:** Create the `launcher/src/renderer/…` files from the File Structure. Tests: `launcher/test/renderer/focus.test.ts`, `launcher/test/renderer/App.test.tsx` (jsdom with a fake `window.atrium`).

**Interfaces:**
- `focus.ts`: `type Grid = number[]` (item count per row); `move(pos: {row: number; col: number}, dir: "up"|"down"|"left"|"right", grid: Grid): {row: number; col: number}`. It clamps the column to the target row's length and never leaves the grid.
- `App` handles:
  - tabs in order `Home · Library · Settings`, switched with `tabPrev/tabNext`
  - `home` → Home tab
  - `quick` → Quick Menu overlay; `back` closes it
  - session `overlay` shows a compact in-game panel: **Resume**, **Close game**, **Quick Menu**
- Views:
  - **Home:** hero of the most recently played game with a Play button; rows **Continue** (last 10 played) and **Installed**.
  - **Library:** grid of portrait cards with store badge "Steam" and search via an on-screen keyboard (letters and digits grid; `action` opens it).
  - **Game page:** hero, title, Play, size, last played.
  - **Settings:**
    - Steam: state line, plus **Connect Steam** when installed and not signed in, which calls `connectSteam`
    - Accent color: 6 swatches, saved in `localStorage` with try/catch
    - System info: release file version
  - **Quick Menu:** brightness and volume sliders (left/right ±5), mute, Wi-Fi, Bluetooth, power profile, Sleep, Restart, Shut Down, Switch to Desktop.
  - **Top bar:** clock (updates each 30 s), Wi-Fi icon, battery % with a charging glyph.
- Empty library with Steam not signed in: a message plus a focused **Connect Steam** button. With Steam not installed: a message only.

- [ ] **Step 1: Failing tests:**
  - `focus.move`:
    - right at the end of a row stays put
    - down onto a shorter row clamps the column
    - up from row 0 stays put
  - `App`:
    - renders the Home hero for the most recent game
    - `tabNext` shows Library with 3 cards
    - `accept` on a card shows the Game page; Play calls `launch("steam:620")`
    - `quick` opens the Quick Menu; `right` on brightness calls `setBrightness(old+5)`
    - session `overlay` shows Resume and Close game; Close game calls `closeGame`
    - an empty library with `signedIn:false` focuses Connect Steam
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement views and styles.
- [ ] **Step 4:** Pass. Also run `npm --prefix launcher run build` locally (renderer + main compile) and confirm it exits 0.
- [ ] **Step 5:** Commit `"launcher: home, library, game page, settings, quick menu"`.

### Task 10: Gaming session — Steam integration flag and gamescope watchdog

**Files:**
- Modify `system_files/usr/bin/atrium-gaming-session`.
- Create `system_files/usr/libexec/atrium/gamescope-watchdog
system_files/usr/libexec/atrium/update-root      root helper: status | check | download (pkexec)
system_files/usr/bin/atrium-update               user-facing wrapper → pkexec update-root
system_files/usr/share/polkit-1/actions/org.atriumos.update.policy
system_files/usr/lib/systemd/system/atrium-update.{service,timer}
launcher/src/main/updates/updates.ts             status, check, download, changelog`.
- Tests: extend `tests/gaming_session.bats`; create `tests/gamescope_watchdog.bats`.

**Interfaces:**
- gamescope command becomes `gamescope -e --hide-cursor-delay 3000 -- <launcher>`. `-e` turns on gamescope's Steam integration, which the overlay and base-layer properties need.
- `gamescope-watchdog PID`:
  - Every `${ATRIUM_WATCHDOG_INTERVAL:-5}` s it runs `${ATRIUM_XPROP:-xprop} -display "${ATRIUM_DISPLAY:-:0}" -root GAMESCOPE_FOCUSED_APP` with `timeout ${ATRIUM_WATCHDOG_TIMEOUT:-5}`.
  - After the first success, 3 consecutive failures send SIGKILL to PID and exit 0.
  - It exits 0 when PID is gone.
  - Before the first success it never kills; gamescope may still be starting.
- The session starts `gamescope-watchdog $$ &` right before `exec`, the same way as the stable-session timer.

- [ ] **Step 1: Failing bats tests (fake xprop, a `sleep 60` stand-in target process):**
  - gamescope args include `-e`
  - watchdog kills the target after 1 success followed by 3 hangs (interval and timeout 0.2 s)
  - watchdog never kills when xprop never succeeded
  - watchdog exits when the target is gone
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement and add a smoke check for the watchdog file.
- [ ] **Step 4:** `tests/run-local.sh` passes.
- [ ] **Step 5:** Commit `"session: gamescope steam integration flag and hang watchdog"`.

### Task 11: OS updates from GitHub

**Files:**
- Create: `system_files/usr/libexec/atrium/update-root`, `system_files/usr/bin/atrium-update`, `system_files/usr/share/polkit-1/actions/org.atriumos.update.policy`, `system_files/usr/lib/systemd/system/atrium-update.service`, `system_files/usr/lib/systemd/system/atrium-update.timer`, `launcher/src/main/updates/updates.ts`.
- Modify: `build_files/build.sh` (`systemctl mask bootc-fetch-apply-updates.timer`, `systemctl enable atrium-update.timer`), `.github/workflows/build.yml` (pass `--label org.opencontainers.image.version=$(date -u +%Y%m%d).${GITHUB_SHA::7}` and `--label org.opencontainers.image.revision=$GITHUB_SHA` to both image builds), `Containerfile.nvidia` (labels carry over from the base, so the nvidia build passes the same labels), `tests/smoke.sh`, `launcher/src/shared/types.ts`, `launcher/src/main/main.ts`, `launcher/src/renderer/views/Settings.tsx`, `launcher/src/renderer/views/Home.tsx`.
- Tests: `tests/update_root.bats`, `launcher/test/main/updates.test.ts`, extend `launcher/test/renderer/App.test.tsx`.

**Interfaces:**
- `update-root status|check|download`. It runs as root via pkexec; the policy `org.atriumos.update` has `allow_active=yes`, the same as session-select.
  - `status`: `bootc status --json` passed through unchanged.
  - `check`: `bootc upgrade --check --quiet`, then `bootc status --json`.
  - `download`: `bootc upgrade --quiet` (stages for next boot, **never `--apply`**), then `bootc status --json`.
  - Uses a `flock -n` on `/run/atrium-update.lock`. If busy, it exits 3 with `update already in progress` on stderr.
  - Exit 2 for a bad argument. For any bootc failure it exits with bootc's exit code and its stderr.
  - The bootc binary is `${ATRIUM_BOOTC:-bootc}` for tests.
- `atrium-update status|check|download` = `exec pkexec /usr/libexec/atrium/update-root "$1"`.
- `atrium-update.service` runs `update-root download` (`Type=oneshot`, `Nice=19`, `IOSchedulingClass=idle`). `atrium-update.timer` fires 15 min after boot, then every 6 h with `RandomizedDelaySec=30m` and `Persistent=true`.
- Types added to `shared/types.ts`:
```ts
export interface OsVersion { version: string|null; digest: string; timestamp: string|null; revision: string|null }
export type UpdateState =
  | { kind: "upToDate"; current: OsVersion; checkedAt: number }
  | { kind: "available"; current: OsVersion; next: OsVersion }
  | { kind: "downloaded"; current: OsVersion; next: OsVersion }   // staged; applies on restart
  | { kind: "busy"; current: OsVersion|null }
  | { kind: "error"; current: OsVersion|null; message: string };
export interface ChangeEntry { sha: string; title: string; date: string }
// AtriumApi additions:
//   updateStatus(): Promise<UpdateState>; checkForUpdates(): Promise<UpdateState>;
//   downloadUpdate(): Promise<UpdateState>; changelog(from: string, to: string): Promise<ChangeEntry[]>;
//   restartToUpdate(): Promise<void>   // = systemctl reboot
```
- `updates.ts`:
  - `parseBootcStatus(json: string): { current: OsVersion|null; staged: OsVersion|null; cached: OsVersion|null }`
    - reads `status.booted.image` / `status.staged.image` / `status.booted.cachedUpdate`
    - `version` from `.version`, `digest` from `.imageDigest`, `timestamp` from `.timestamp`
    - `revision` is the part after the last `.` in version when it looks like a hex sha (7–40 chars), else null
  - `toUpdateState(parsed, now): UpdateState`:
    - staged with a digest ≠ current → `downloaded`
    - else cached with a digest ≠ current → `available`
    - else `upToDate`
  - `class Updates { constructor(run: Runner, fetchJson: (url: string) => Promise<unknown>, now: () => number) }` with `status()`, `check()` and `download()`. Each one runs `atrium-update <verb>` with a 15 min timeout and parses the result. Exit 3 gives `busy`. Any other non-zero gives `error` with the trimmed last stderr line, or `Couldn't reach GitHub` when stderr mentions `dial tcp|no such host|connection refused|timeout`.
  - `changelog(fromSha, toSha)`:
    - calls `https://api.github.com/repos/MacAttack1/atriumos/compare/<from>...<to>`
    - maps `commits[]` to `{sha: sha.slice(0,7), title: commit.message.split("\n")[0], date: commit.author.date}`, newest first
    - drops merge commits (`title` starting `Merge pull request`)
    - returns `[]` on any failure; GitHub rate limits are not an error
- UI:
  - **Settings → Updates** shows the current version, the state line and an action button:
    - **Check for updates**
    - **Download** when `available`
    - **Restart to update** when `downloaded`
  - **What's new** lists the changelog entries for `current.revision...next.revision`.
  - **Home** shows a slim banner when `downloaded` ("Update ready, restart to apply"). Pressing `accept` on it opens Settings → Updates.
  - The launcher calls `updateStatus()` at start and every 30 min, so a background download shows up on its own.

- [ ] **Step 1: Failing tests:**
  - `update_root.bats` (fake bootc on PATH, temp lock via `ATRIUM_UPDATE_LOCK`):
    - `check` runs `upgrade --check --quiet`, then `status --json`
    - `download` runs `upgrade --quiet` and never `--apply`
    - bad verb exits 2
    - when the lock is held, it exits 3 and bootc is not called
    - a bootc failure passes its exit code and stderr through
  - `updates.test.ts`:
    - `parseBootcStatus` on fixtures: booted only; booted plus cachedUpdate; booted plus staged; null `version`
    - `toUpdateState` for all three outcomes
    - revision parsed from `20261216.84e5010`; `null` for `45.20261216`
    - exit 3 gives `busy`
    - stderr `dial tcp: lookup ghcr.io: no such host` gives `error` "Couldn't reach GitHub"
    - `changelog` drops merge commits and returns `[]` when fetchJson rejects
  - `App.test.tsx`:
    - `downloaded` state shows the Home banner and Restart to update in Settings
    - `available` shows Download, and clicking it calls `downloadUpdate`
    - `error` shows the message
  - Smoke checks:
    - root mode: `build.sh` masks `bootc-fetch-apply-updates.timer` and enables `atrium-update.timer`; the workflow sets the version label
    - image mode: `systemctl is-enabled bootc-fetch-apply-updates.timer` prints `masked`; `atrium-update.timer` is enabled; `/usr/libexec/atrium/update-root` is executable
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `tests/run-local.sh` passes.
- [ ] **Step 5:** Commit `"updates: background downloads from GitHub, never auto-reboot; launcher update screen"`.

### Task 12: CI, hardware checklist, and acceptance

**Files:** Modify `.github/workflows/build.yml` (the checks job installs Node 22 via `actions/setup-node@v4` and runs `npm --prefix launcher ci && npm --prefix launcher test`). Create `docs/testing/phase2-acceptance.md`.

- [ ] **Step 1:** Push. Expected: checks job green (bats, pytest-free, vitest); both images build; in-image smoke passes (launcher binary, sandbox, steam, xprop, brightnessctl, watchdog).
- [ ] **Step 2:** Write `phase2-acceptance.md`. On Deck and Legion Go S, controller only:
  1. Boots to the AtriumOS launcher (not the placeholder), right way up.
  2. D-pad, stick, A, B and bumpers navigate; no double moves.
  3. Settings → Connect Steam shows Steam's sign-in once. After signing in, the Steam window goes away and the launcher returns.
  4. Installed Steam games appear with artwork.
  5. Play launches the game, and it takes the screen.
  6. Home during the game shows the in-game panel over the game. Resume returns; the game keeps running.
  7. "…" during the game opens the Quick Menu. If not, record it; the fallback is Home then "…".
  8. Quick Menu brightness, volume, Wi-Fi, power profile and Sleep work.
  9. Close game returns to Home. Quitting from inside the game also returns to Home.
  10. Steam's own UI never appears except for the sign-in in item 3.
  11. Switch to Desktop and back still work, with the Phase 1 items unchanged.
  12. Frozen gamescope: from SSH, `pkill -STOP gamescope`. Within about 20 s it's killed, and the crash fallback lands on the desktop after repeats.
  13. Updates: Settings → Updates shows the installed version. After a newer image is published, **Check for updates** shows it with What's new, **Download** stages it, and the Home banner appears. Nothing reboots by itself. **Restart to update** boots the new version, and the boot menu still offers the previous one.
  14. Leave the device on for over 6 h (or `sudo systemctl start atrium-update.service`). A newer version downloads in the background and the banner appears without any action.
  15. Updates offline (Wi-Fi off): **Check for updates** shows "Couldn't reach GitHub".
- [ ] **Step 3:** Commit `"phase 2: CI node checks and acceptance checklist"`.
