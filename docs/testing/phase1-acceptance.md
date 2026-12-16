# Phase 1 acceptance test

Run on each device with the matching ISO. Use only the controller, except during the installer itself and the NVIDIA key-enrollment screen.

**Blocking:** items 0–6 on Steam Deck and Legion Go S must pass before Phase 1 closes.
**Not blocking:** NVIDIA failures are logged as beta known issues.

## Before you start

1. Make sure both GitHub packages (`atriumos`, `atriumos-nvidia`) are **Public**. The installer downloads AtriumOS from there.
2. Get an ISO: Actions → **iso** → open the latest successful run → **Artifacts** → `atriumos-iso` (handhelds, AMD/Intel) or `atriumos-nvidia-iso`. Unzip it to get the `.iso`. (No recent run? Actions → iso → **Run workflow**.)
3. Write it to a USB stick (Fedora Media Writer, balenaEtcher or Ventoy).
4. Boot from USB. Leave Secure Boot **on** where the firmware has it.
5. Have Wi-Fi or Ethernet available: the install downloads the system.

## Checklist

| # | Check | Pass when |
|---|---|---|
| 0 | Live USB | The USB boot menu offers "Install AtriumOS". It boots to a KDE desktop that calls itself **AtriumOS** (not "Fedora Remix") in the installer and in System Settings → About. |
| 1 | Install and first boot | Connect to the internet from the network icon, open the installer, choose the disk and create your account. Install finishes, and the device reboots into the AtriumOS placeholder screen, right way up (not sideways on the Deck). |
| 2 | Controller | D-pad and left stick move the highlight one step per press; A selects; B does nothing harmful. "Sleep" suspends the device and pressing power wakes it back to the menu. |
| 3 | Switch to Desktop | "Switch to Desktop" lands in the KDE desktop within 15 s. |
| 4 | Return to Gaming | The "Return to Gaming Mode" desktop icon first warns that desktop apps will close; **Cancel** keeps you on the desktop, **Switch to Gaming Mode** brings back the placeholder within 15 s, with no password prompt. Double-clicking the icon switches only once. If KDE asks whether to trust the launcher, note it. |
| 5 | Boot default | Restart from Desktop Mode; the device boots into Gaming Mode. |
| 6 | Crash fallback | From SSH or a text console (Ctrl+Alt+F3), run `pkill -f placeholder/app.py` three times within a minute. The device lands in Desktop Mode and doesn't loop. Then reboot: it comes back in Gaming Mode. Separately, switching Desktop ↔ Gaming three times in a row normally must **not** trigger this fallback. |
| 7 | NVIDIA key enrollment (NVIDIA ISO only) | After install, open Konsole in Desktop Mode and run `ujust enroll-secure-boot-key` (if that recipe is missing: `sudo mokutil --import /etc/pki/akmods/certs/akmods-ublue.der`), set a password, and reboot. The blue MOK screen appears once; choose Enroll MOK and enter the password. After that, items 1–6 pass or are logged as beta issues. Until enrolled, Gaming Mode falls back to Desktop (expected). |
| 8 | Rollback | Run `sudo bootc upgrade`, then reboot. `bootc status` lists a rollback deployment, and the previous version appears in the boot menu. |
| 9 | Secure Boot (standard ISO) | No key-enrollment screen appears during install or first boot. |

## Results

| Device | ISO | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Steam Deck | standard | | | | | | | | n/a | | | |
| Legion Go S | standard | | | | | | | | n/a | | | |
| Desktop (Intel + NVIDIA) | nvidia | | | | | | | | | | n/a | |
| Laptop (i7-11800H + RTX 3060) | nvidia | | | | | | | | | | n/a | |

File each failure as a GitHub issue and link it in Notes.
