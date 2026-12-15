# AtriumOS — Design

Date: 2026-12-15
Owner: MacAttack1 (GitHub)

## 1. Intent

AtriumOS is a Linux distribution for gaming handhelds and PCs. It installs from a USB stick and boots straight into a console-style launcher — like SteamOS Gaming Mode — that shows **every game the user owns from every store, plus retro/emulated games, in one place**. A Desktop Mode is one menu item away, and there is a one-tap way back to Gaming Mode. A companion Android app lets the user browse their library and start installs remotely.

**Why:** the owner wants one reliable, all-in-one, console-like experience instead of juggling Steam, Heroic, Lutris, emulator front-ends and desktop tools. Existing all-in-one launchers (e.g. Orbit Launcher on Windows) have been unreliable. The owner plans to release AtriumOS publicly if it works well.

## 2. Goals

- Installable ISO: write to USB, boot, install to disk.
- Boots into the AtriumOS launcher (Gaming Mode); "Switch to Desktop" in the power menu; "Return to Gaming Mode" icon on the desktop.
- Fully usable with a controller, using all Steam Deck controls (D-pad, sticks, ABXY, bumpers/triggers, back paddles L4/L5/R4/R5, trackpads, Steam and "…" buttons). Also Legion Go S controls.
- Unified library: Steam, Epic, GOG, Amazon at launch; EA, Ubisoft, Battle.net later.
- Sign in to each store from inside the launcher; install, update, uninstall, launch from the launcher.
- Browse and buy from each store's storefront inside the launcher.
- Emulation built in: emulators preinstalled, per-system ROM folders created automatically, emulated games appear in the library with artwork and launch directly in the right emulator.
- Android companion app: view library, queue installs, see download progress — on the same home Wi-Fi.
- Clean, modern UI (not retro).
- Safe updates with rollback, suitable for non-technical users.

## 3. Non-goals (for the first release)

- Remote installs from outside the home network (no relay server, no Tailscale requirement). A relay may come later if users ask.
- iOS companion app (later).
- Xbox / Microsoft Store PC games (cannot run on Linux).
- EA app, Ubisoft Connect, Battle.net in v1 (planned for a later phase).
- Shipping any ROMs, BIOS/firmware files, or Switch emulators.
- Visual or functional carry-over from the owner's earlier "No Late Fees" launcher. This is a fresh product.

## 4. Anti-goals (would be a failure even if it technically works)

- Users ever needing a terminal or keyboard to install, set up, update or recover.
- An update that leaves a device unbootable with no rollback.
- The Steam client's UI showing up during normal use.
- A cluttered, ad-filled, or retro-themed interface.
- A public README, repo description or website that names emulators or console makers' trademarks, or that links to ROM/BIOS sources. The owner's GitHub account was suspended once, likely over such references. **Owner's decision:** the rule covers public-facing pages only (README, repo description, website, release notes). Source code, the image recipe and published images may list emulator packages normally, the way Bazzite and similar distros do. Nothing ROM- or BIOS-related appears anywhere.

## 5. Constraints

- **Base:** Fedora Atomic, image-based (bootc/OCI image), in the Universal Blue ecosystem (how Bazzite is built). Chosen by the owner.
- **Builds:** GitHub Actions on the owner's GitHub (MacAttack1); images published to GHCR (free for public images).
- **Hardware at launch:** Steam Deck (LCD + OLED) and Lenovo Legion Go S (AMD Ryzen Z2 Go) — the devices the owner can test. Other AMD handhelds/desktops should work via shared drivers but are "best effort". A separate NVIDIA image variant (drivers built in) for desktops/laptops, like Bazzite's -nvidia images; the owner has an Intel+NVIDIA desktop and an i7-11800H/RTX 3060 laptop to test it.
- **Steam must stay installed and running hidden** in the background, because Steam games need the Steam client for DRM. *Designer's call:* during first-time setup the Steam sign-in (including Steam Guard) is done **once** in Steam's own login screen, framed by AtriumOS. That is the only time Steam UI shows. If a user skips Steam or has no account, Steam stays hidden and never asks them to log in. Steam downloads appear in the shared Downloads list; pausing and reordering them is best effort and may be read-only where Steam offers no supported control.
- **Secure Boot** (*designer's call*): the standard image avoids drivers that need user key enrollment, so handhelds install with Secure Boot on and no keyboard. The NVIDIA image requires the one-time key enrollment at the first reboot (typed password). This is accepted, because NVIDIA systems are PCs with keyboards; the installer shows clear instructions.
- **Epic / GOG / Amazon** have no official Linux clients; use the open-source CLIs behind Heroic: `legendary` (Epic), `gogdl` (GOG), `nile` (Amazon). They are GPL-3.0; AtriumOS is open source and will be licensed GPL-3.0 to stay compatible.
- **Budget:** near-zero. No paid servers at launch.
- **ISO size vs GitHub:** GitHub release assets are capped at 2 GB; the ISO will be larger. ISO hosting must be elsewhere (see §9).
- The owner builds Android apps on their phone (Code on the Go / AndroidIDE) as well as on PC, so the companion app must be buildable there.

## 6. Approaches considered (OS base)

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Fedora Atomic image (Universal Blue / Bazzite-style)** | Read-only system image built free in GitHub Actions; atomic updates; previous version selectable at boot; handheld drivers already exist in this ecosystem. Not CachyOS; system changes go in the image recipe. | **Chosen** — rollback safety and free automated builds matter most for a console OS released to others. |
| B. CachyOS remix (archiso + Calamares) | CachyOS kernel/handheld work, easy to tinker. Rolling updates can break a system with no one-click rollback. | Rejected. |
| C. Arch with SteamOS-style A/B partitions | Closest to Valve's design, but the update system must be built and maintained from scratch. | Rejected — most work, little gain over A. |

## 7. Decided design

### 7.1 Boot, sessions and switching
- Display manager autologins into the **AtriumOS Gaming** session: `gamescope` running the launcher full-screen (gamescope-session style).
- Steam starts hidden inside the session (silent/no-UI mode) so Steam games launch and Steam Input works.
- **Desktop Mode** = KDE Plasma (Wayland), the same desktop SteamOS uses.
- Power menu in the launcher: Sleep, Restart, Shut Down, **Switch to Desktop**. Switching sets the next session and logs out (equivalent of SteamOS's `steamos-session-select`); the next login goes to Plasma.
- A **Return to Gaming Mode** desktop icon/launcher does the reverse.
- Default boot is always Gaming Mode.

### 7.2 Controls
- Controller-first everywhere: D-pad/stick to move, A select, B back, X/Y contextual actions, bumpers switch tabs.
- **Steam/Home button** → opens Home/Library from anywhere (including over a running game; the game keeps running).
- **"…" / Quick Access button** → Quick Menu overlay: brightness, volume, Wi-Fi, Bluetooth, battery, performance profile (TDP), and "Close game".
- Back paddles mappable per game; trackpads work as mouse in launcher and desktop.
- Read Deck/Legion Go S controls via **InputPlumber** (used by ChimeraOS/Bazzite). Equivalent buttons are mapped on Legion Go S.
- *Designer's call on input ownership:* **InputPlumber owns the physical controller** and presents one virtual controller to games, so there is no double input. Steam's handling of the Steam/"…" buttons is disabled, so Home and Quick Menu always open AtriumOS, even over Steam games. Per-game remapping (paddles and other buttons) is done by AtriumOS through InputPlumber profiles. A game can opt into Steam Input (a per-game toggle on the game page) for games that need Steam's layouts; then Steam Input receives the virtual controller, while Home and "…" stay with AtriumOS.
- On-screen keyboard available everywhere text is entered (store logins, search, store browsing).

### 7.3 Launcher UI ("clean and modern")
- Dark by default, one accent color (user-selectable), generous spacing, large game artwork, smooth motion. Not retro.
- Top navigation tabs: **Home · Library · Stores · Emulation · Downloads · Settings**, with clock, Wi-Fi and battery at top right.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Home   Library   Stores   Emulation   Downloads    ⚙     12:41 ▮▮▮ 78% │
├──────────────────────────────────────────────────────────────────────┤
│  [        large artwork of last-played game        ]                 │
│   Game title  ·  Store  ·  14h played               [ ▶ Play ]       │
│                                                                      │
│  Continue    ▢ ▢ ▢ ▢ ▢ ▢                                             │
│  Installed   ▢ ▢ ▢ ▢ ▢ ▢                                             │
│  Retro       ▢ ▢ ▢ ▢ ▢ ▢   (per-system collections)                   │
└──────────────────────────────────────────────────────────────────────┘
```

- **Home:** hero of last-played game, rows for Continue, Installed, Recently Added, Retro.
- **Library:** one grid of all games; each card shows a small store badge; filters by store, installed/not installed, emulated system; search.
- **Game page:** artwork, Play / Install / Update / Uninstall, size, playtime, store, launch options (e.g. Proton version, controller layout).
- **Downloads:** queue with progress, pause/resume/cancel, reorder; free storage shown.
- **Stores:** a tile per connected store; opens that store's own website storefront inside the launcher (embedded browser) so users can browse and buy with their store account. Purchased games then appear in the library after a refresh.
- **Settings:** store accounts (connect/disconnect), accent color, emulation folders, phone pairing, updates, performance, system info.

### 7.4 Library and store integration
- **Steam:** owned and installed games from the local Steam install/account; install/launch via the hidden Steam client.
- **Epic** via `legendary`, **GOG** via `gogdl`, **Amazon** via `nile`: sign-in (OAuth through embedded browser), library sync, install, update, uninstall, launch through Proton (via `umu-launcher`).
- Cloud saves (*designer's call*): Steam syncs its own saves. Epic saves sync via `legendary` and GOG saves via `gogdl` where supported, on game launch and exit, and a simple conflict prompt asks which save to keep. Amazon has no cloud saves in v1; the game page says so.
- All stores merged into one library; games owned on more than one store show once with a store picker.
- Artwork: from the stores where available, with SteamGridDB as fallback.
- **Later phase:** EA app, Ubisoft Connect, Battle.net — run their official Windows launchers under Proton in managed prefixes and import their libraries.

### 7.5 Emulation
- Emulators preinstalled in the OS image: RetroArch (with cores for older systems) plus standalone emulators where they are clearly better (Dolphin, PCSX2, DuckStation, PPSSPP). Each preconfigured for Deck / Legion Go S controls, with a hotkey to open the emulator menu or quit.
- On first boot the OS creates `~/Games/ROMs/<system>/` for every supported system and `~/Games/BIOS/`. A small README inside explains where files go (inside the OS only).
- The launcher watches these folders; new files appear in **Emulation** and **Library** with artwork (e.g. libretro thumbnails) and launch directly in the mapped emulator.
- The Emulation tab shows systems as collections; per-system default emulator can be changed in Settings.
- No ROMs, BIOS files or Switch emulators are shipped.

### 7.6 Companion app (Android)
- Native Android app (Kotlin), so it builds both in Android Studio and on the phone in Code on the Go. APK released on the owner's GitHub; iOS later.
- **Pairing:** scan a QR code shown in launcher Settings / first-time setup. After pairing, the phone finds the device automatically on the same Wi-Fi (local network discovery).
- **Features:** browse full library (all stores + emulation) with artwork and search; tap Install to queue a download; live download progress; pause/cancel; see free storage.
- If the device is asleep/off or not on the same network, the app says so and does nothing. No wake-on-LAN.
- The launcher exposes a local-network API for this, accepted only from paired phones.

### 7.7 Installer and first-time setup
- Bootable ISO with a graphical installer (the Universal Blue/Fedora ISO tooling). Two downloads: standard (AMD/Intel graphics, handhelds) and NVIDIA.
- **The NVIDIA image ships as "beta / best effort"** in the first public release (owner's decision). It does not hold up the release. Hybrid Intel+NVIDIA laptops are included in the beta. If Gaming Mode proves unreliable on a machine, falling back to the launcher full-screen inside Plasma is acceptable.
- After install, a **controller-friendly first-time setup** in the launcher: language, Wi-Fi, create user (or autologin default), store sign-ins (skippable), emulation folders, pair phone (skippable). No keyboard needed.

### 7.8 Updates
- OS updates (including the launcher, which ships inside the image) download in the background and apply on next reboot. The previous version stays selectable at boot as a fallback.
- Launcher shows "Update ready — restart to apply" with a short changelog.

### 7.9 Branding and repo
- Name: **AtriumOS** (checked 2026-12-15: only prior use is an archived 2023 hobby floppy OS; no Linux distro or gaming product).
- The public repo page and README describe AtriumOS as a gaming-focused Linux OS with a unified game library. They do not name emulators or console makers, and they do not link to ROM/BIOS sources. Code, image recipe and images are normal and public (see §4).
- License: GPL-3.0.

## 8. Phasing (proposed by designer)

1. Bootable image + Gaming/Desktop session switching with a placeholder launcher; tested on Deck + Legion Go S.
2. Launcher core: UI shell, controller navigation, Quick Menu, Steam library + launch.
3. Epic, GOG, Amazon sign-in, library, installs, downloads queue.
4. Emulation: folders, emulator configs, scanning, artwork, launch.
5. Stores tab (embedded storefronts), first-time setup, ISO builds, NVIDIA variant → **first public release**.
6. Android companion app.
7. Later: EA/Ubisoft/Battle.net; optional relay for remote installs; iOS app.

## 9. Left to the builder

- Launcher UI framework and backend language (must run smoothly under gamescope on a handheld, support an embedded Chromium-class browser for storefronts and OAuth, and handle controllers). Designer's lean: Qt 6/QML front end with QtWebEngine, plus a background service that owns libraries, downloads and the phone API.
- Exact Universal Blue base image, kernel choice, and handheld support packages (InputPlumber, TDP control tooling).
- Exact emulator/core list and per-system emulator defaults.
- Data storage, sync cadence, artwork caching.
- Local API/pairing protocol details (must be authenticated and local-network only).
- ISO hosting location given the 2 GB GitHub release cap (free options such as SourceForge are acceptable; pick and document).
- Test strategy (VMs for image/installer, real hardware for controls and gamescope).
