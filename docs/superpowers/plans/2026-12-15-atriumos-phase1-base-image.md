# AtriumOS Phase 1 — Base Image & Session Switching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce bootable AtriumOS images (standard + NVIDIA) and installer ISOs. They autologin into a gamescope "Gaming" session running a placeholder launcher, can switch to KDE Plasma Desktop and back, and are verified on Steam Deck and Legion Go S.

**Architecture:** A bootc container image built `FROM` a Universal Blue Kinoite base (stock Fedora kernel, so Secure Boot works on handhelds without key enrollment) and built by GitHub Actions into GHCR. The image adds gamescope, InputPlumber, an SDDM autologin scheme, a root helper (via polkit) that rewrites the autologin session and restarts the display manager, and a throwaway pygame placeholder launcher. Plan 2 replaces the placeholder with the real launcher.

**Tech Stack:** Fedora Atomic / bootc, Universal Blue `kinoite-main` / `kinoite-nvidia` images, Podman, GitHub Actions, bootc-image-builder (anaconda-iso), gamescope, InputPlumber, SDDM, polkit, Bash + bats-core, Python 3 + pygame + pytest.

**Spec:** `docs/specs/2026-12-15-atriumos-design.md`

**Later plans (written when this one ships):** 2 Launcher core + Steam · 3 Epic/GOG/Amazon + downloads · 4 Emulation · 5 Stores tab, first-time setup, release ISOs · 6 Android companion app.

## Global Constraints

- OS base: Fedora Atomic, image-based (bootc), Universal Blue ecosystem.
- Images built by GitHub Actions on GitHub user `MacAttack1`, published to GHCR as `ghcr.io/macattack1/atriumos` and `ghcr.io/macattack1/atriumos-nvidia`.
- Standard image must not need Secure Boot key enrollment (stock Fedora kernel, no out-of-tree signed kmods). The NVIDIA image may need one-time key enrollment.
- Default boot always lands in Gaming Mode. Desktop Mode = KDE Plasma (Wayland).
- License GPL-3.0.
- Public README / repo description: describe AtriumOS as "a gaming-focused Linux OS with a unified game library". No emulator names, console-maker trademarks, or ROM/BIOS links.
- Users never need a terminal to switch modes.
- Steam is NOT part of Phase 1 (Plan 2).

## Review Focus

1. **Switching while no user exists / multiple users exist:** autologin init must pick the first human user (UID ≥ 1000, lowest UID) and never write `User=` empty. → bats test in Task 4.
2. **Switch requested twice quickly or with a bad argument:** the helper must reject anything but `gaming|desktop` with exit code 2 and must not touch the config. → bats test in Task 3.
3. **Launcher crashes or exits in the Gaming session:** the session must not drop the user at a black screen forever; SDDM `Relogin=true` restarts it. Fall back to Desktop after 3 crashes within 60 s. → bats test in Task 4.
4. **Controller-only user in placeholder:** with no keyboard, D-pad/stick + A must reach every menu item; B does nothing harmful. → pytest in Task 5.
5. **NVIDIA hybrid laptop where gamescope fails to start:** the same crash fallback (Review Focus 3) lands in Plasma instead of looping. → covered by the Task 4 test, verified on hardware in Task 8.

---

### Task 1: Repository scaffold and CI image build

**Files:**
- Create: `Containerfile`, `build_files/build.sh`, `.github/workflows/build.yml`, `tests/smoke.sh`, `README.md`, `LICENSE` (GPL-3.0 text), `Justfile`

**Interfaces:**
- Produces: build arg `BASE_IMAGE` (default `ghcr.io/ublue-os/kinoite-main:latest`); image `localhost/atriumos:test` from `just build`; `tests/smoke.sh <image>` exits 0 when every check passes and prints `SMOKE OK`. Later tasks append checks to `tests/smoke.sh` and copy files under `system_files/` (mirrors `/`) via one `COPY system_files/ /` line.

- [ ] **Step 1:** Run `podman pull ghcr.io/ublue-os/kinoite-main:latest` and `podman pull ghcr.io/ublue-os/kinoite-nvidia:latest`. Expected: both pull. If `kinoite-nvidia` doesn't exist, use `kinoite-nvidia-open` and record it in the README build section.
- [ ] **Step 2: Write the failing smoke test.** `tests/smoke.sh IMAGE` runs `podman run --rm "$IMAGE" bash -c '…'` with these checks, each failing loudly: `test -f /usr/share/atriumos/release` and it contains `NAME=AtriumOS`; `bootc container lint` passes.
- [ ] **Step 3:** Run `just build && tests/smoke.sh localhost/atriumos:test`. Expected: FAIL (release file missing / build missing).
- [ ] **Step 4: Implement.** The `Containerfile` follows the ublue `image-template` layout: `ARG BASE_IMAGE`, `FROM ${BASE_IMAGE}`, `COPY system_files/ /`, `RUN /ctx/build.sh` (build_files mounted as `/ctx`), finishing with `bootc container lint`. `system_files/usr/share/atriumos/release` contains `NAME=AtriumOS` and `VERSION=0.1.0`. `Justfile` targets: `build` (podman build, tag `localhost/atriumos:test`), `build-nvidia` (BASE_IMAGE = nvidia tag, tag `localhost/atriumos-nvidia:test`), `smoke`. The README uses the exact neutral wording from Global Constraints.
- [ ] **Step 5:** Run `just build && just smoke`. Expected: `SMOKE OK`.
- [ ] **Step 6: CI.** `.github/workflows/build.yml` on push to `main`, on pull requests, and daily: build, run `tests/smoke.sh`, push to `ghcr.io/macattack1/atriumos:latest` plus a date tag (main branch only). Verify a green run on GitHub.
- [ ] **Step 7:** Commit `"scaffold AtriumOS bootc image and CI"`.

### Task 2: Gaming packages

**Files:** Modify `build_files/build.sh`, `tests/smoke.sh`

**Interfaces:** Produces installed `gamescope`, `inputplumber` (service enabled), `python3-pygame`, `bats` (build-time only, not in the final image).

- [ ] **Step 1:** Add smoke checks: `rpm -q gamescope inputplumber python3-pygame`; `systemctl is-enabled inputplumber.service` prints `enabled`.
- [ ] **Step 2:** `just build && just smoke`. Expected: FAIL, packages missing.
- [ ] **Step 3:** In `build.sh`: `dnf5 install -y gamescope inputplumber python3-pygame` and `systemctl enable inputplumber.service`. If `inputplumber` isn't in the Fedora repos, enable the ublue COPR that provides it (`ublue-os/packages`), install it, then disable that COPR so it isn't left enabled in the image.
- [ ] **Step 4:** `just build && just smoke`. Expected: `SMOKE OK`.
- [ ] **Step 5:** Commit `"add gamescope, inputplumber, pygame"`.

### Task 3: Session-select root helper + polkit

**Files:**
- Create: `system_files/usr/libexec/atrium/session-select-root`, `system_files/usr/bin/atrium-session-select`, `system_files/usr/share/polkit-1/actions/org.atriumos.session-select.policy`, `system_files/usr/share/polkit-1/rules.d/50-atriumos-session-select.rules`
- Test: `tests/session_select.bats`

**Interfaces:**
- Produces: `atrium-session-select gaming|desktop` (user-facing; runs `pkexec /usr/libexec/atrium/session-select-root <mode> "$USER"`).
- `session-select-root MODE USER` writes `${ATRIUM_SDDM_CONF_DIR:-/etc/sddm.conf.d}/zz-atrium-autologin.conf`:
  ```
  [Autologin]
  User=<USER>
  Session=<atrium-gaming.desktop | plasma.desktop>
  Relogin=true
  ```
  It writes via a temp file and `mv` (atomic), then runs `systemctl restart display-manager` unless `ATRIUM_NO_RESTART=1`. Exit codes: 0 ok, 2 bad mode or empty user (config untouched).
- The polkit rule allows `org.atriumos.session-select` for active local sessions without a password.

- [ ] **Step 1: Write failing bats tests** (`ATRIUM_SDDM_CONF_DIR=$BATS_TMPDIR`, `ATRIUM_NO_RESTART=1`):
  - `gaming writes atrium session`: file contains `Session=atrium-gaming.desktop`, `User=deck`, `Relogin=true`.
  - `desktop writes plasma session`: `Session=plasma.desktop`.
  - `bad mode exits 2 and leaves file unchanged`: pre-seed the file, run with `steam`, assert status 2 and identical content.
  - `empty user exits 2`.
  - `repeated calls are idempotent`: run gaming twice; the file equals a single run's output.
- [ ] **Step 2:** `bats tests/session_select.bats`. Expected: FAIL (script missing).
- [ ] **Step 3:** Implement both scripts, the policy (with annotation `org.freedesktop.policykit.exec.path` = `/usr/libexec/atrium/session-select-root`) and the rule.
- [ ] **Step 4:** `bats tests/session_select.bats`. Expected: all pass. Add a smoke check that the four files exist and the scripts are executable. Add a CI step that runs the bats suite.
- [ ] **Step 5:** Commit `"add session-select helper"`.

### Task 4: Gaming session, autologin init, crash fallback

**Files:**
- Create: `system_files/usr/share/wayland-sessions/atrium-gaming.desktop`, `system_files/usr/bin/atrium-gaming-session`, `system_files/usr/libexec/atrium/autologin-init`, `system_files/usr/lib/systemd/system/atrium-autologin-init.service`
- Test: `tests/gaming_session.bats`, `tests/autologin_init.bats`

**Interfaces:**
- Consumes: `session-select-root` (Task 3).
- `atrium-gaming-session` execs `${ATRIUM_GAMESCOPE:-gamescope} --hide-cursor-delay 3000 -- ${ATRIUM_LAUNCHER:-/usr/bin/atrium-launcher}`. Before that it records a timestamp in `${XDG_STATE_HOME:-$HOME/.local/state}/atrium/session-starts`, keeping only the last 3. If the 3 recorded starts fall within 60 s, it runs `atrium-session-select desktop` instead of gamescope and clears the file.
- `autologin-init` (systemd oneshot, `Before=display-manager.service`, `ConditionPathExists=!/etc/sddm.conf.d/zz-atrium-autologin.conf`) picks the human user with the lowest UID ≥ 1000 from `${ATRIUM_PASSWD:-/etc/passwd}`, excluding `nobody` and shells ending in `nologin`/`false`, and calls `session-select-root gaming <user>` with `ATRIUM_NO_RESTART=1`. If there is no such user it exits 0 and writes nothing.
- The session file has `Name=AtriumOS Gaming`, `Exec=/usr/bin/atrium-gaming-session`, `Type=Application`.

- [ ] **Step 1: Write failing tests.**
  - `gaming_session.bats` uses a fake gamescope (a script that echoes its args) on `ATRIUM_GAMESCOPE`, a temp `HOME`, and a fake `atrium-session-select` on PATH that records its args:
    - `launches gamescope with launcher`: output contains `-- /usr/bin/atrium-launcher`.
    - `three starts within 60s falls back to desktop`: pre-seed 2 recent timestamps; run; the fake session-select received `desktop` and gamescope was not run.
    - `old starts don't trigger fallback`: pre-seed 2 timestamps older than 120 s; gamescope runs.
  - `autologin_init.bats`:
    - `picks lowest human uid`: passwd with `nobody` (65534), `colby` (1001), `anna` (1000, `/bin/bash`), `svc` (1002, `/sbin/nologin`) gives `User=anna`.
    - `no human user writes nothing`.
    - `existing config untouched`: config pre-seeded with `User=colby` is still `User=colby` after the run.
- [ ] **Step 2:** Run both suites. Expected: FAIL.
- [ ] **Step 3:** Implement the files. Enable `atrium-autologin-init.service` in `build.sh`. Disable any Steam autostart the base ships (`/etc/xdg/autostart/steam.desktop` if present).
- [ ] **Step 4:** Run both suites. Expected: pass. Add a smoke check that the session file, scripts and enabled service exist.
- [ ] **Step 5:** Commit `"add gaming session with crash fallback and autologin init"`.

### Task 5: Placeholder launcher (throwaway, replaced in Plan 2)

**Files:**
- Create: `system_files/usr/lib/atrium/placeholder/menu.py`, `system_files/usr/lib/atrium/placeholder/app.py`, `system_files/usr/bin/atrium-launcher`
- Test: `tests/placeholder/test_menu.py`

**Interfaces:**
- `menu.py`: `class Menu` with `items: list[tuple[str, list[str]]]` = `[("Switch to Desktop", ["atrium-session-select","desktop"]), ("Restart", ["systemctl","reboot"]), ("Shut Down", ["systemctl","poweroff"])]`; `selected: int`; `move(delta: int) -> None` (wraps around); `handle(event: str) -> list[str] | None`, where event is one of `"up"|"down"|"accept"|"back"`. Only `"accept"` returns a command.
- `app.py`: full-screen pygame window, dark background, "AtriumOS" title, the menu. Maps joystick hat/axis/button 0 (A) and arrow keys/Enter into `Menu.handle`, then runs the returned command with `subprocess.run`.
- `atrium-launcher`: `exec python3 /usr/lib/atrium/placeholder/app.py`.

- [ ] **Step 1: Write failing tests:**
  - `test_down_then_accept_runs_restart`: `handle("down")` returns `None`; `handle("accept")` returns `["systemctl","reboot"]`.
  - `test_up_wraps_to_last`: `handle("up")` from 0 gives selected == 2.
  - `test_back_does_nothing`: `handle("back")` returns `None` and selected is unchanged.
  - `test_every_item_reachable`: pressing down N times visits indices 0, 1, 2, 0.
- [ ] **Step 2:** `pytest tests/placeholder -v`. Expected: FAIL (import error).
- [ ] **Step 3:** Implement `menu.py`, `app.py` and the wrapper.
- [ ] **Step 4:** `pytest tests/placeholder -v`. Expected: pass. Add pytest to CI and a smoke check that `atrium-launcher` is executable.
- [ ] **Step 5:** Commit `"add placeholder launcher"`.

### Task 6: Return to Gaming Mode from Desktop

**Files:**
- Create: `system_files/usr/share/applications/atrium-return-to-gaming.desktop`, `system_files/etc/skel/Desktop/atrium-return-to-gaming.desktop` (symlink to the first), `system_files/usr/share/icons/hicolor/scalable/apps/atriumos.svg` (simple placeholder mark)

**Interfaces:** Consumes `atrium-session-select gaming`. The entry has `Name=Return to Gaming Mode`, `Exec=atrium-session-select gaming`, `Icon=atriumos`, `Categories=System;`.

- [ ] **Step 1:** Add a smoke check: `desktop-file-validate /usr/share/applications/atrium-return-to-gaming.desktop` passes and the skel link resolves.
- [ ] **Step 2:** `just build && just smoke`. Expected: FAIL.
- [ ] **Step 3:** Create the files. Also run `desktop-file-validate` on `atrium-gaming.desktop`.
- [ ] **Step 4:** `just build && just smoke`. Expected: `SMOKE OK`.
- [ ] **Step 5:** Commit `"add return to gaming mode entry"`.

### Task 7: NVIDIA variant and ISO builds

**Files:** Modify `.github/workflows/build.yml`. Create `.github/workflows/iso.yml`, `iso/config.toml`.

**Interfaces:** Produces images `ghcr.io/macattack1/atriumos` and `ghcr.io/macattack1/atriumos-nvidia`, plus workflow artifacts `atriumos-<date>.iso` and `atriumos-nvidia-<date>.iso`.

- [ ] **Step 1:** Change `build.yml` to a matrix `{name: atriumos, base: kinoite-main}`, `{name: atriumos-nvidia, base: <nvidia tag from Task 1>}`. The smoke test runs for both. For the nvidia variant, add the check `rpm -q nvidia-driver || rpm -qa | grep -q kmod-nvidia`.
- [ ] **Step 2:** Push and verify both matrix jobs go green and both images appear in GHCR.
- [ ] **Step 3:** `iso.yml` is manual dispatch plus run on tags `v*`. It runs `quay.io/centos-bootc/bootc-image-builder --type anaconda-iso --rootfs btrfs` against each GHCR image, with `iso/config.toml` (empty customizations, so Anaconda prompts for user creation). Upload the ISOs as workflow artifacts. Public hosting is decided in Plan 5.
- [ ] **Step 4:** Dispatch the workflow. Expected: two ISO artifacts, each under 8 GB.
- [ ] **Step 5:** Commit `"add nvidia variant and ISO builds"`.

### Task 8: Install and acceptance test on real hardware

**Files:** Create `docs/testing/phase1-acceptance.md` (the checklist below, with a results table per device).

- [ ] **Step 1: VM pass.** Boot the standard ISO in a UEFI VM (virt-manager, Secure Boot on), install, reboot. Expected: no key-enrollment screen; autologin lands in the gamescope placeholder.
- [ ] **Step 2: Run on Steam Deck, Legion Go S (standard ISO, Secure Boot on where the firmware has it), the NVIDIA desktop and the RTX 3060 laptop (NVIDIA ISO).** Use a controller only, except for the Anaconda install and the NVIDIA key enrollment. Record pass/fail for each item:
  1. Install completes and reboots into Gaming (placeholder visible, correct orientation, not sideways on the Deck).
  2. D-pad/stick + A operate the menu; B does nothing harmful.
  3. "Switch to Desktop" lands in Plasma within 15 s.
  4. Plasma desktop has the "Return to Gaming Mode" icon; launching it returns to Gaming within 15 s with no password prompt.
  5. Reboot from Desktop and it boots back into Gaming (default rule).
  6. Kill the launcher 3 times quickly (`pkill -f placeholder/app.py` from SSH or a TTY). It falls back to Plasma and doesn't loop.
  7. NVIDIA only: the key-enrollment screen appears once with clear instructions; after enrolling, items 1–6 pass, or failures are recorded as beta notes.
  8. `rpm-ostree status` / `bootc status` shows the previous deployment available for rollback after one `bootc upgrade`.
- [ ] **Step 3:** File every failure as a GitHub issue and fix the blocking ones (items 1–6 on the handhelds) before closing Phase 1. NVIDIA failures are recorded as beta known issues and don't block.
- [ ] **Step 4:** Commit the results doc `"phase 1 acceptance results"` and tag `v0.1.0-alpha`.
