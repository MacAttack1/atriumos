# Phase 2 acceptance test

Run on each device. Use only the controller, except for the Steam sign-in (use the on-screen keyboard or a USB keyboard) and SSH steps.

**Blocking:** items 1–15 on Steam Deck and Legion Go S (updates 13–15 included), plus items 16, 17 and 20 (transparent in-game panel, back behavior, sign-in on top), must pass before Phase 2 closes.
**Informational (record, never blocking):** items 18 (watchdog display) and 19 (frozen before start). **Not blocking (beta only):** all NVIDIA results (Desktop and Laptop); log failures as beta known issues.

## Before you start

You need a device running this Phase 2 build. Either:

- **Fresh install:** get the latest ISO (Actions -> **iso** -> latest successful run -> **Artifacts**, unzip to get the `.iso`; no recent run? **Run workflow**), write it to USB and install as in the Phase 1 checklist. Or
- **Upgrade an installed Phase 1 device:** if the device is not already tracking the published image, run `sudo bootc switch ghcr.io/macattack1/atriumos:latest` (use `atriumos-nvidia` for NVIDIA devices). Then run `sudo bootc upgrade` and reboot.

Both GitHub packages must be **Public**. Have an SSH connection to the device ready for items 12 and 18. Have a Steam account with at least one installed game (or one you can install from Desktop Mode).

## Checklist

| # | Check | Pass when |
|---|---|---|
| 1 | Boot to launcher | The device boots to the AtriumOS launcher (not the Phase 1 placeholder), right way up. |
| 2 | Navigation | D-pad, stick, A, B and bumpers navigate; there are no double moves. |
| 3 | Connect Steam | Settings -> Connect Steam shows Steam's sign-in window once. After signing in, the Steam window goes away and the launcher returns. |
| 4 | Library | Installed Steam games appear with artwork. |
| 5 | Play | Play launches the game, and it takes the screen. |
| 6 | In-game panel | Home during the game shows the in-game panel over the game. Resume returns to the game; the game keeps running. |
| 7 | Quick Menu button | "..." during the game opens the Quick Menu. If not, record it; the fallback is Home then "...". |
| 8 | Quick Menu controls | Brightness, volume, Wi-Fi, power profile and Sleep work. |
| 9 | Closing games | Close game returns to Home. Quitting from inside the game also returns to Home. |
| 10 | Steam stays hidden | Steam's own UI never appears except for the sign-in in item 3. |
| 11 | Desktop switch | Switch to Desktop and back still work, with the Phase 1 items (3, 4, 5, 6) unchanged. |
| 12 | Frozen gamescope | From SSH, run `pkill -STOP gamescope`. Within about 20 s it is killed, and the crash fallback lands on the desktop after repeats. |
| 13 | Update check and apply | Settings -> Updates shows the installed version. After a newer image is published, **Check for updates** shows it with What's new, **Download** stages it, and the Home banner appears. Nothing reboots by itself. **Restart to update** boots the new version, and the boot menu still offers the previous one. |
| 14 | Background update | Leave the device on for over 6 h (or run `sudo systemctl start atrium-update.service`). A newer version downloads in the background and the banner appears without any action. |
| 15 | Updates offline | With Wi-Fi off, **Check for updates** shows "Couldn't reach GitHub". |
| 16 | Transparent in-game panel | The in-game panel shows the game running behind it (the overlay window is transparent), not a solid background. |
| 17 | Back in Quick Menu | B inside the in-game Quick Menu returns to the in-game panel, not straight to the game. Home from the panel resumes the game. |
| 18 | Watchdog display | From SSH while in Gaming Mode, run `xprop -display :0 -root GAMESCOPE_FOCUSED_APP`. Pass only when it prints `GAMESCOPE_FOCUSED_APP(CARDINAL) = <number>`. If it prints `not found.`, gamescope's Steam integration (`-e`) is not active: record it (the overlay items will likely fail too). If it says "unable to open display", gamescope's Xwayland is not `:0` and the frozen-screen watchdog is inactive: record it. Run it as the session user. |
| 19 | Frozen before start | Record whether a gamescope that freezes at startup (before the launcher appears) is ever recovered. This is a known gap; note the behavior, no pass/fail. |
| 20 | Sign-in on top | The Steam sign-in window appears **on top of** the launcher (not hidden behind it) and disappears after signing in. |

## Results

Mark each cell pass, fail or n/a (for item 19, write the observed behavior).

| Device | Image | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Steam Deck | standard | | | | | | | | | | | | | | | | | | | | | |
| Legion Go S | standard | | | | | | | | | | | | | | | | | | | | | |
| Desktop (Intel + NVIDIA) | nvidia (beta) | | | | | | | | | | | | | | | | | | | | | |
| Laptop (i7-11800H + RTX 3060) | nvidia (beta) | | | | | | | | | | | | | | | | | | | | | |

File each failure as a GitHub issue and link it in Notes.
