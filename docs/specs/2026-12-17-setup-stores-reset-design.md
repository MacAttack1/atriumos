# AtriumOS — First-time setup, all-store library and downloads, factory reset, boot polish

Date: 2026-12-17 · Builds on `docs/specs/2026-12-15-atriumos-design.md` (the main design). Where this document is silent, the main design stands.

## 1. Intent

The owner installed AtriumOS on a Steam Deck. It now boots straight into Gaming Mode and Steam is signed in, but the library shows nothing to download, because the launcher only reads games already on disk. The owner wants AtriumOS to feel like a finished console OS, the way SteamOS does in Big Picture mode:

- a **first-time setup** that walks through everything, including signing in to every store;
- **one library and one Downloads list** for every store, with installs started from the launcher;
- everything from setup **changeable later in Settings**;
- a **factory reset** in Settings that resets the OS;
- **no GRUB menu** on boot, and a **custom loading animation** with a bird/parrot theme ("atrium" suggests an aviary to the owner);
- **American English** everywhere, and a **language picker** in setup.

The owner plans a public release, so all of this must work for people who are not the owner, on a handheld with no keyboard.

## 2. Goals

1. First boot opens a full-screen, controller-only **setup**: language → Wi-Fi → store sign-ins (Steam, Epic, GOG, Amazon; each skippable) → emulation folders (skippable) → phone pairing (skippable) → done. Setup runs once; after that the launcher starts in the library.
2. **Steam:** the library shows every owned game, installed or not. Install from the launcher. Steam downloads show in the Downloads list with live progress.
3. **Epic, GOG, Amazon:** sign in, sync the library, install, update, uninstall, launch (main design §7.4).
4. **Downloads tab:** one list for all stores: progress, speed, pause, resume, cancel, reorder, free storage. Full control for Epic, GOG and Amazon; for Steam, whatever Steam supports (main design §5).
5. **Settings** has a home for every setup step: Language, Wi-Fi, Accounts (each store: connected or not, sign in, sign out), Emulation folders, Phone. Plus **System → Factory reset**.
6. **Factory reset** returns the device to the state right after installation: all games on the internal drive, saves, downloads, files, Wi-Fi networks, store sign-ins and settings erased, system settings back to defaults, setup runs again. AtriumOS stays on the version currently installed (nothing is downloaded).
7. **Boot:** no GRUB menu on a normal boot; a custom animated boot splash; the same bird motif in the launcher's own loading moments.
8. **American English** in every user-facing string, doc, comment and file name, enforced by an automated check.

## 3. Non-goals

- Translating the launcher into languages beyond the launch set (§7.6).
- EA, Ubisoft, Battle.net (main design: later phase).
- Remote installs from the phone (the Android app is its own phase; setup only includes pairing once that phase exists — until then the step is hidden).
- A redesign of the library's look. The new visual direction (an arched "atrium" hero, warm accent) is a separate design the owner will see as a mockup; this work uses the current style and must not block on it.
- Downloading or reinstalling the OS during factory reset.

## 4. Anti-goals (failure even if it technically works)

- AtriumOS asking for, seeing, storing or sending a store password. Sign-in always happens on the store's own page or in the store's own client.
- Steam's own UI appearing on its own, unasked (main design §5). Installing a Steam game must not throw the user into Steam's interface; if Steam's install dialog cannot be avoided (§7.3), it appears only right after the user pressed Install, framed by AtriumOS, and the launcher returns by itself.
- A factory reset that can be started by one mistaken press, leaves the device unbootable, or leaves a store signed in.
- Any step of setup that needs a physical keyboard. (The on-screen keyboard is fine for a store's login page.)
- The GRUB menu becoming unreachable when it is actually needed (a failed boot, or choosing the previous version after a bad update).
- Bird artwork that copies an existing character, logo or mascot.

## 5. Constraints

- All main-design constraints hold (image-based Fedora Atomic, GPL-3.0, root helpers with fixed verbs only, no automatic reboots for updates, no ROMs/BIOS, the README naming rule).
- Root actions (factory reset, locale, GRUB settings) go through pkexec + polkit helpers with fixed verbs, like `session-select-root` and `update-root`.
- Gaming Mode runs the launcher under gamescope; embedded login pages must run in the launcher's own Chromium (Electron) with the on-screen keyboard.
- Store tools: `legendary` (Epic), `gogdl` (GOG), `nile` (Amazon), games run through `umu-launcher`/Proton (main design §5, §7.4).
- Steam stays installed and running hidden.

## 6. Approaches considered

### 6.1 Knowing which Steam games are owned
1. **Steam's website, signed in once inside the launcher** (QR code from the Steam phone app, or the normal web login). AtriumOS then reads the owned list the way the Steam store page does. Password goes only to Steam's page. *Picked by the owner's go-ahead.*
2. Steam Web API key pasted by the user. Rejected: developer-oriented, fiddly on a handheld, bad for a public release.
3. Reading Steam's local caches. Rejected: undocumented, partly encrypted, can break with any Steam update.

### 6.2 Factory reset
1. **Erase in place, then reboot into setup** (*picked, designer's call*). A root helper stops the session, deletes the user's home contents and other per-device state, restores changed system settings to the image defaults, keeps the user account so the device can still sign in automatically, and reboots. Uses well-understood operations; nothing is downloaded.
2. A new OS "stateroot" (bootc's experimental reset). Truest to "like new", but experimental, it also deletes the user account (setup would then need to create one), and it needs the old state cleaned up after. Rejected for now; revisit when bootc's reset is stable.
3. Reinstall from the ISO. Not a Settings feature. Rejected.

The owner asked for "a factory reset that resets the OS". Approach 1 resets everything the user or the device changed; the OS files themselves are image-based and cannot drift, so this is equivalent for the owner's purpose. The user account is kept (name only; its home is emptied) because the installer created it and autologin needs one.

### 6.3 Hiding GRUB
1. **Hide the menu unless the previous boot failed, and make the "boot succeeded" mark work** (*picked*). Fedora already hides the menu after a successful boot (`menu_auto_hide`), but on AtriumOS the mark is never written because `/boot` is read-only (`grub2-set-bootflag: Creating tmpfile failed: Read-only file system` in the owner's report), so the menu shows every time. Fix the mark and set `menu_auto_hide`.
2. Timeout 0 always. Rejected: the menu becomes unreachable after a bad update (anti-goal).

### 6.4 Boot animation
1. **A Plymouth theme of our own** (*picked*), drawn from original SVG artwork, rendered to frames at build time; the launcher reuses the same artwork for its loading screen and spinners.
2. A video splash. Rejected: Plymouth themes are frame/script based, and a video would be heavy for the initramfs.

## 7. Decided design

### 7.1 Setup flow
- Shown when the launcher finds no "setup complete" marker for the user (and after a factory reset). It is full-screen, controller-only, with a step indicator, **Back** on B and **Continue** on A. Every store step has **Skip**.
- **Language:** a list of the launch languages (§7.6), each shown in its own language. Choosing one sets the launcher language immediately and the system language (for Desktop Mode and games) through a root helper.
- **Wi-Fi:** list of networks, connect (on-screen keyboard for the password), or **Skip** if wired/offline. Store steps that need the internet say so and offer Skip when offline.
- **Stores**, one screen each, in the order Steam, Epic, GOG, Amazon:
  - **Steam:** (a) Steam's own sign-in window is brought forward, framed by AtriumOS (as today), and supports Steam's QR code; (b) then Steam's website sign-in (QR code first) so AtriumOS can see the full library. If (a) is already done (as on the owner's Deck), it shows as done.
  - **Epic, GOG, Amazon:** the store's login page in an embedded browser window inside the launcher.
  - Connected stores get a check mark; the library starts syncing in the background right away.
- **Emulation folders:** the existing folder setup from the main design, skippable.
- **Phone:** pairing QR code (hidden until the companion app phase ships).
- **Done:** "You're all set" → library, with sync progress shown.

### 7.2 Settings
- **Language**, **Wi-Fi**, **Accounts**, **Emulation**, **Phone** pages reuse the setup screens.
- **Accounts:** one row per store: status (Connected as <name> / Not connected), Sign in / Sign out, last sync time, Sync now. Signing out removes the store's tokens; installed games stay but cannot launch until signed in again (said on screen).
- **System → Factory reset** (§7.4).

### 7.3 Library and Downloads
- Library filters: All · Installed · Not installed, and by store. Not-installed games show an **Install** button and their download size where the store reports it.
- Games owned on more than one store show once, with a store picker (main design §7.4).
- **Downloads tab** (top navigation, main design §7.3): active download on top with progress, speed and time left; queue below with reorder (move up/down), pause/resume, cancel; finished and failed items with Retry; free space on each library drive. One download runs at a time per store by default.
- Installing a **Steam** game should not show Steam's UI. Phase 1 starts with a short spike on the Deck's software to find a silent method. *Designer's call:* if none works, AtriumOS brings Steam's own install dialog forward, framed like the Steam sign-in, only right after the user presses Install, and returns to the launcher as soon as the download is queued. The owner is told which one shipped.
- Install location: the internal drive by default; SD cards and extra drives selectable in Settings (Storage) and at install time when more than one is available.

### 7.4 Factory reset
- **Settings → System → Factory reset.** One screen lists exactly what will be erased (games installed on the internal drive with total size, saves not synced to the cloud, store sign-ins, Wi-Fi networks, files in the home folder, settings) and what stays (AtriumOS version, the user account name).
- Confirmation: **hold A for 5 seconds** on a red "Erase everything" button; releasing early cancels. Then a final screen "Erasing…" with no cancel once started.
- What it does, as root via a fixed-verb helper: stop the gaming session and Steam; sign out of all stores (delete their tokens); erase the user's home contents; forget Wi-Fi networks and Bluetooth pairings; reset changed system settings to the image defaults, except the user account and the machine's identity needed to boot; remove AtriumOS setup state so setup runs; reboot.
- *Designer's call, from the owner's "resets the OS":* "system settings" covers everything changed after installation, not only `/etc`: packages layered with rpm-ostree and removed overrides (`rpm-ostree reset`, which works offline from the local repository and takes effect on the reboot), system-wide Flatpaks, other user accounts, extra systemd units and the hostname. Kept: the installer-created user account (emptied), the machine identity, the NVIDIA Secure Boot key enrollment (firmware state, not touchable from the OS), and the GRUB fallback entry for the previous OS version.
- External drives (*owner's decision*): SD cards and any drive other than the internal one are never touched: no erasing, no formatting. After the reset AtriumOS can find the games on them again. The confirmation screen says SD cards and other drives are left as they are, and the erase list counts only games on the internal drive.
- Power loss during reset must still leave a bootable system that either finishes the reset or starts setup.

### 7.5 Boot
- GRUB: hidden on normal boots; shown automatically after a failed boot. *Designer's call:* a boot counts as successful only once the Gaming Mode session (or Desktop Mode, when the user chose it) has stayed up for 60 seconds, the same "stable session" moment the crash fallback already uses; a boot that reaches the login screen but keeps crashing is not marked good; reachable by holding a key/button at power-on (documented). The "previous version" boot entry stays available there.
- Plymouth theme **"Atrium"**: an original, geometric parrot drawn in a few flat shapes, wings opening and folding in a loop while booting, above the AtriumOS wordmark; deep blue-black background, warm amber and teal accents. Same theme for the LUKS/password prompt if ever shown, and for shutdown.
- The launcher's startup screen and loading spinners use the same bird (a short wing-beat loop), so boot → launcher feels like one continuous animation.
- The artwork lives in the repo as SVG source with a script that renders the frames, so it can be edited later.

### 7.6 Language and spelling
- Launcher strings move to translation files. Launch languages (*designer's call*): English (United States), Spanish, Portuguese (Brazil), French, German. Translations are written by the builder and marked for native-speaker review before the public release.
- The system language set in setup applies to Desktop Mode and games.
- American English everywhere (strings, docs, comments). An automated check in CI fails on common British spellings (colour, favourite, behaviour, cancelled, licence as a noun, centre, grey, catalogue, -ise verbs, and similar), with an allow-list for third-party text such as license files.

## 8. Phasing (designer's proposal)

Each phase is its own plan and its own update to the owner's Deck:

1. **Steam library + Downloads tab** (owned games via Steam web sign-in, Steam installs and download progress).
2. **First-time setup + Settings pages + language picker + American English check** (setup includes the Steam steps from phase 1).
3. **Epic, GOG, Amazon** (sign-in in setup and Accounts, library, installs in the Downloads list, launch through Proton, cloud saves per main design).
4. **Factory reset.**
5. **Boot polish:** hidden GRUB, Plymouth theme, launcher loading animation.

Phases 4 and 5 are independent of 1–3 and can move earlier if the owner prefers. The next plan covers phase 1 only.

*Designer's call:* setup's step list is data-driven from phase 2: a store's step appears only once that store's support has shipped (so in phase 2, Epic, GOG and Amazon are hidden, like the Phone step).

Verification: launcher and helper logic get automated tests; anything that only shows on a booted device (reset, GRUB, Plymouth, Steam installs) gets a checklist the owner runs on the Deck, as with earlier phases. No VM boot test exists in CI today, and none is added in these phases.

## 9. Left to the builder

- How to install a Steam game without Steam's UI (e.g. Steam's install URL with its dialog suppressed, or preparing the game's manifest so the hidden client downloads it), and how much pause/reorder Steam allows.
- Where the Steam web session is kept and how it is refreshed; it must be stored only on the device, readable only by the user.
- How to write GRUB's boot-success mark on a read-only `/boot`, and which button reveals the menu on a Steam Deck.
- The exact list of per-device state that factory reset clears, as long as §7.4 holds.
- Download sizes where a store does not report them.
- Packaging `legendary`, `gogdl`, `nile` and `umu-launcher` into the image.

## 10. Owner decisions
- Factory reset leaves SD cards and other drives alone (2026-12-17).

