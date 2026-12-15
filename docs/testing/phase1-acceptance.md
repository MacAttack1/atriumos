# Phase 1 acceptance test

Run on each device with the matching ISO. Use only the controller, except during the installer itself and the NVIDIA key-enrollment screen.

**Blocking:** items 1–6 on Steam Deck and Legion Go S must pass before Phase 1 closes.
**Not blocking:** NVIDIA failures are logged as beta known issues.

## Before you start

1. Download the ISO artifact from the latest `iso` workflow run (Actions tab).
2. Write it to a USB stick (Fedora Media Writer, balenaEtcher or Ventoy).
3. Boot from USB. Leave Secure Boot **on** where the firmware has it.

## Checklist

| # | Check | Pass when |
|---|---|---|
| 1 | Install and first boot | Install finishes, and the device reboots into the AtriumOS placeholder screen, right way up (not sideways on the Deck). |
| 2 | Controller | D-pad and left stick move the highlight one step per press; A selects; B does nothing harmful. |
| 3 | Switch to Desktop | "Switch to Desktop" lands in the KDE desktop within 15 s. |
| 4 | Return to Gaming | The "Return to Gaming Mode" desktop icon brings back the placeholder within 15 s, with no password prompt. If KDE asks whether to trust the launcher, note it. |
| 5 | Boot default | Restart from Desktop Mode; the device boots into Gaming Mode. |
| 6 | Crash fallback | From SSH or a text console (Ctrl+Alt+F3), run `pkill -f placeholder/app.py` three times within a minute. The device lands in Desktop Mode and doesn't loop. |
| 7 | NVIDIA key enrollment (NVIDIA ISO only) | After install, open Konsole in Desktop Mode and run `ujust enroll-secure-boot-key` (if that recipe is missing: `sudo mokutil --import /etc/pki/akmods/certs/akmods-ublue.der`), set a password, and reboot. The blue MOK screen appears once; choose Enroll MOK and enter the password. After that, items 1–6 pass or are logged as beta issues. Until enrolled, Gaming Mode falls back to Desktop (expected). |
| 8 | Rollback | Run `sudo bootc upgrade`, then reboot. `bootc status` lists a rollback deployment, and the previous version appears in the boot menu. |
| 9 | Secure Boot (standard ISO) | No key-enrollment screen appears during install or first boot. |

## Results

| Device | ISO | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Steam Deck | standard | | | | | | | n/a | | | |
| Legion Go S | standard | | | | | | | n/a | | | |
| Desktop (Intel + NVIDIA) | nvidia | | | | | | | | | n/a | |
| Laptop (i7-11800H + RTX 3060) | nvidia | | | | | | | | | n/a | |

File each failure as a GitHub issue and link it in Notes.
