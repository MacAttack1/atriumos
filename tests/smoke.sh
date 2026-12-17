#!/usr/bin/env bash
# AtriumOS smoke test.
#   tests/smoke.sh IMAGE        full check inside a built image (podman; used in CI)
#   tests/smoke.sh --root DIR   file-level checks against a source tree (local dev)
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "${1:-}" == "--root" ]]; then
  MODE=root
  ROOT="${2:?--root needs a directory}"
else
  MODE=image
  IMAGE="${1:?usage: smoke.sh IMAGE | --root DIR}"
fi

fail=0
check() {  # check "description" command...
  local desc="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "ok   $desc"; else echo "FAIL $desc"; fail=1; fi
}

if [[ "$MODE" == image ]]; then
  # Run the in-image half of this script inside the container.
  podman run --rm -v "$REPO/tests:/tests:ro,z" "$IMAGE" bash /tests/smoke.sh --root /
  exit $?
fi

r() { printf '%s%s' "${ROOT%/}" "$1"; }
in_image() { [[ "$ROOT" == "/" ]]; }

# --- Task 1: identity ---------------------------------------------------------
check "release file names AtriumOS" grep -qx 'NAME=AtriumOS' "$(r /usr/share/atriumos/release)"
if in_image; then
  check "bootc container lint" bootc container lint
fi

# --- Task 2: gaming packages --------------------------------------------------
PKGS=(gamescope inputplumber kdialog steam xprop brightnessctl)
if in_image; then
  for p in "${PKGS[@]}"; do check "package $p installed" rpm -q "$p"; done
  # shellcheck disable=SC2016  # expanded by the inner bash, on purpose
  check "inputplumber enabled" bash -c '[[ $(systemctl is-enabled inputplumber.service) == enabled ]]'
else
  for p in "${PKGS[@]}"; do check "build.sh installs $p" grep -qE "dnf5 install .*\b$p\b" "$REPO/build_files/build.sh"; done
  check "build.sh enables inputplumber" grep -q 'systemctl enable inputplumber.service' "$REPO/build_files/build.sh"
fi

# --- Device fixes: InputPlumber calls the launcher makes ---------------------------
check "InputPlumber polkit rule installed" test -f "$(r /usr/share/polkit-1/rules.d/50-atriumos-inputplumber.rules)"
if in_image; then
  # The rule names InputPlumber's action ids; they must exist in the shipped InputPlumber.
  for id in $(grep -oE '"org\.shadowblip\.[A-Za-z.]+"' /usr/share/polkit-1/rules.d/50-atriumos-inputplumber.rules | tr -d '"'); do
    check "InputPlumber defines polkit action $id" grep -q "id=\"$id\"" /usr/share/polkit-1/actions/org.shadowblip.InputPlumber.policy
  done
fi

# --- Steam Deck extras ---------------------------------------------------------------
# Valve's speaker tuning for the Deck (Bazzite's steamdeck-dsp package).
if in_image; then
  check "package steamdeck-dsp installed" rpm -q steamdeck-dsp
else
  check "build.sh installs steamdeck-dsp" grep -qE 'dnf5 install .*\bsteamdeck-dsp\b' "$REPO/build_files/build.sh"
fi
# In Gaming Mode nothing takes over the power key the way Plasma does, so logind's default
# (power off on a short press) would apply. A short press sleeps; a long press powers off.
LOGIND_CONF="$(r /usr/lib/systemd/logind.conf.d/50-atriumos-power-key.conf)"
check "logind: short power press sleeps" grep -qx 'HandlePowerKey=suspend' "$LOGIND_CONF"
check "logind: long power press powers off" grep -qx 'HandlePowerKeyLongPress=poweroff' "$LOGIND_CONF"

# --- Task 7 (launcher plan): system controls ---------------------------------
if in_image; then
  for p in wireplumber NetworkManager bluez; do check "base provides $p" rpm -q "$p"; done
  check "base provides a power-profiles service (ppd or tuned-ppd)" rpm -q --whatprovides ppd-service
fi

# --- Task 3: session switching --------------------------------------------------
check "session-select-root executable" test -x "$(r /usr/libexec/atrium/session-select-root)"
check "atrium-session-select executable" test -x "$(r /usr/bin/atrium-session-select)"
check "polkit action installed" test -f "$(r /usr/share/polkit-1/actions/org.atriumos.session-select.policy)"
check "no redundant polkit rule" test ! -e "$(r /usr/share/polkit-1/rules.d/50-atriumos-session-select.rules)"
check "polkit lets the active user switch" grep -q "<allow_active>yes</allow_active>" "$(r /usr/share/polkit-1/actions/org.atriumos.session-select.policy)"

# --- Task 4: gaming session -----------------------------------------------------
check "gaming session file" test -f "$(r /usr/share/wayland-sessions/atrium-gaming.desktop)"
check "gaming session script executable" test -x "$(r /usr/bin/atrium-gaming-session)"
check "gamescope-watchdog executable" test -x "$(r /usr/libexec/atrium/gamescope-watchdog)"
check "gaming session passes -e to gamescope" grep -q -- '-e --hide-cursor-delay 3000 --' "$(r /usr/bin/atrium-gaming-session)"
check "autologin-init executable" test -x "$(r /usr/libexec/atrium/autologin-init)"
check "autologin-init unit" test -f "$(r /usr/lib/systemd/system/atrium-autologin-init.service)"
if in_image; then
  # shellcheck disable=SC2016  # expanded by the inner bash, on purpose
  check "autologin-init enabled" bash -c '[[ $(systemctl is-enabled atrium-autologin-init.service) == enabled ]]'
  check "no steam autostart" test ! -e /etc/xdg/autostart/steam.desktop
else
  check "build.sh enables autologin-init" grep -q 'systemctl enable atrium-autologin-init.service' "$REPO/build_files/build.sh"
fi

# --- Task 5: launcher ------------------------------------------------------------
check "atrium-launcher executable" test -x "$(r /usr/bin/atrium-launcher)"
# shellcheck disable=SC2016  # the literal script text, on purpose
check "atrium-launcher execs the Electron app" grep -q 'exec "${ATRIUM_ELECTRON:-/usr/lib/atrium/launcher/atrium-launcher}" --ozone-platform=x11 --enable-features=UseOzonePlatform --enable-transparent-visuals "\$@"' "$(r /usr/bin/atrium-launcher)"
check "atrium-launcher records gamescope's display for the watchdog" grep -q 'gamescope-display' "$(r /usr/bin/atrium-launcher)"
check "no placeholder launcher shipped" test ! -e "$(r /usr/lib/atrium/placeholder)"
if in_image; then
  check "launcher binary executable" test -x /usr/lib/atrium/launcher/atrium-launcher
  # shellcheck disable=SC2016  # expanded by the inner bash, on purpose
  check "chrome-sandbox is setuid root" bash -c '[[ $(stat -c "%a %U" /usr/lib/atrium/launcher/chrome-sandbox) == "4755 root" ]]'
  missing=$(ldd /usr/lib/atrium/launcher/atrium-launcher 2>&1 | grep 'not found' || true)
  check "launcher libraries all resolve" test -z "$missing"
  [[ -z "$missing" ]] || echo "$missing"
else
  check "build.sh installs Electron runtime libs" grep -qE 'dnf5 install .*\bnss\b.*\bgtk3\b|dnf5 install .*\bgtk3\b.*\bnss\b' "$REPO/build_files/build.sh"
  check "launcher project present" test -f "$REPO/launcher/package.json"
  check "tests dir has no placeholder tests" test ! -e "$REPO/tests/placeholder"
  check "Containerfile builds launcher in a node stage" grep -q 'AS launcher' "$REPO/Containerfile"
  check "Containerfile copies linux-unpacked" grep -q 'linux-unpacked' "$REPO/Containerfile"
  check "build.sh sets chrome-sandbox setuid" grep -q 'chmod 4755 /usr/lib/atrium/launcher/chrome-sandbox' "$REPO/build_files/build.sh"
fi

# --- Task 6: return to gaming --------------------------------------------------
RTG=/usr/share/applications/atrium-return-to-gaming.desktop
check "return-to-gaming entry exists" test -f "$(r $RTG)"
check "return-to-gaming runs session-select" grep -qx 'Exec=atrium-session-select gaming' "$(r $RTG)"
check "skel desktop copy matches" cmp "$(r $RTG)" "$(r /etc/skel/Desktop/atrium-return-to-gaming.desktop)"
check "atriumos icon present" test -f "$(r /usr/share/icons/hicolor/scalable/apps/atriumos.svg)"

# --- Task 7: variants ------------------------------------------------------------
if in_image; then
  check "release records variant" grep -qE '^VARIANT=(standard|nvidia)$' /usr/share/atriumos/release
  if grep -qx 'VARIANT=nvidia' /usr/share/atriumos/release; then
    check "nvidia driver present" bash -c 'rpm -q nvidia-driver || rpm -qa | grep -q kmod-nvidia'
  fi
else
  # shellcheck disable=SC2016  # literal text searched for in build.sh
  check "build.sh records variant" grep -q 'VARIANT=${VARIANT:-standard}' "$REPO/build_files/build.sh"
  check "live ISO Containerfile present" test -f "$REPO/iso/Containerfile.live"
  check "live build script present" test -x "$REPO/iso/src/build.sh"
  # shellcheck disable=SC2016  # literal text searched for in build.sh
  check "installer installs the chosen AtriumOS image" grep -q 'ostreecontainer --url=${IMAGE_REF}' "$REPO/iso/src/build.sh"
  check "live session does not autologin into Gaming Mode" grep -q 'systemctl disable atrium-autologin-init.service' "$REPO/iso/src/build.sh"
  check "ISO boot entries use the ISO label" bash -c "label=\$(sed -n 's/^label: *\"\\(.*\\)\"/\\1/p' '$REPO/iso/src/iso.yaml'); [[ -n \$label ]] && [[ \$(grep -c \"CDLABEL=\$label \" '$REPO/iso/src/iso.yaml') -ge 2 ]]"
  check "iso workflow uses titanoboa" grep -q 'ublue-os/titanoboa@' "$REPO/.github/workflows/iso.yml"
  check "iso workflow present" test -f "$REPO/.github/workflows/iso.yml"
fi

# --- Final review fixes ----------------------------------------------------------
check "autologin-init runs every boot" bash -c "! grep -q ConditionPathExists '$(r /usr/lib/systemd/system/atrium-autologin-init.service)'"
if ! in_image; then
  check "image linked to repo" grep -q 'org.opencontainers.image.source=https://github.com/MacAttack1/atriumos' "$REPO/Containerfile"
  check "iso job logs in to ghcr" grep -q 'podman login ghcr.io' "$REPO/.github/workflows/iso.yml"
fi

# --- NVIDIA layer (built from Containerfile.nvidia) --------------------------------
if in_image; then
  if grep -qx 'VARIANT=nvidia' /usr/share/atriumos/release; then
    kver=$(rpm -q --queryformat '%{evr}.%{arch}' kernel-core)
    check "nvidia kmod matches installed kernel" bash -c "find /usr/lib/modules/$kver -name 'nvidia*.ko*' | grep -q ."
    check "initramfs built for installed kernel" test -f "/usr/lib/modules/$kver/initramfs.img"
    check "akmods signing cert present" test -f /etc/pki/akmods/certs/akmods-ublue.der
    check "32-bit nvidia libs for Steam" bash -c "rpm -qa | grep -q 'nvidia-driver-libs.*i686'"
    check "only one kernel installed" bash -c "[[ \$(ls /usr/lib/modules | wc -l) == 1 ]]"
  fi
else
  check "nvidia Containerfile present" test -f "$REPO/Containerfile.nvidia"
  check "nvidia build script present" test -x "$REPO/build_files/nvidia.sh"
  check "nvidia build keeps 32-bit libs" grep -q 'MULTILIB=1' "$REPO/build_files/nvidia.sh"
  check "workflow resolves akmods tag" grep -q 'ostree.linux' "$REPO/.github/workflows/build.yml"
fi

# --- OS updates -------------------------------------------------------------------
check "update-root executable" test -x "$(r /usr/libexec/atrium/update-root)"
check "atrium-update executable" test -x "$(r /usr/bin/atrium-update)"
check "update polkit action installed" test -f "$(r /usr/share/polkit-1/actions/org.atriumos.update.policy)"
check "update polkit lets the active user update" grep -q "<allow_active>yes</allow_active>" "$(r /usr/share/polkit-1/actions/org.atriumos.update.policy)"
check "update service unit" test -f "$(r /usr/lib/systemd/system/atrium-update.service)"
check "update timer unit" test -f "$(r /usr/lib/systemd/system/atrium-update.timer)"
check "update-root never applies" bash -c "! grep -q -- '--apply' '$(r /usr/libexec/atrium/update-root)'"
if in_image; then
  # shellcheck disable=SC2016  # expanded by the inner bash, on purpose
  check "bootc auto-apply timer is masked" bash -c '[[ $(systemctl is-enabled bootc-fetch-apply-updates.timer) == masked ]]'
  # shellcheck disable=SC2016  # expanded by the inner bash, on purpose
  check "atrium-update timer enabled" bash -c '[[ $(systemctl is-enabled atrium-update.timer) == enabled ]]'
else
  check "build.sh masks the bootc auto-apply timer" grep -q 'systemctl mask bootc-fetch-apply-updates.timer' "$REPO/build_files/build.sh"
  check "build.sh enables the update timer" grep -q 'systemctl enable atrium-update.timer' "$REPO/build_files/build.sh"
  check "workflow labels image version" grep -q 'org.opencontainers.image.version=' "$REPO/.github/workflows/build.yml"
  check "workflow labels image revision" grep -q 'org.opencontainers.image.revision=' "$REPO/.github/workflows/build.yml"
  check "both builds carry the labels" bash -c "[[ \$(grep -c 'image.version=' '$REPO/.github/workflows/build.yml') -ge 2 ]]"
fi

# --- Branding (os-release) ---------------------------------------------------------
# shellcheck disable=SC2016  # $(...) below is expanded by the inner bash, on purpose
if in_image; then
  check "os-release names AtriumOS" grep -qx 'NAME="AtriumOS"' /usr/lib/os-release
  check "os-release pretty name is AtriumOS" grep -qE '^PRETTY_NAME="AtriumOS ' /usr/lib/os-release
  check "os-release id is atriumos, like fedora" bash -c 'grep -qx "ID=atriumos" /usr/lib/os-release && grep -qE "^ID_LIKE=\"?fedora" /usr/lib/os-release'
  check "os-release keeps Fedora version for dnf" bash -c '[[ $(. /usr/lib/os-release; echo "$VERSION_ID") == $(rpm -E %fedora) ]]'
  check "no Fedora Remix name left" bash -c '! grep -qi "remix" /usr/lib/os-release'
else
  check "build.sh brands os-release" grep -q 'NAME="AtriumOS"' "$REPO/build_files/build.sh"
fi

if ! in_image; then
  check "release tags build and publish images" bash -c "grep -A2 '^  push:' '$REPO/.github/workflows/build.yml' | grep -q 'tags:'"
  check "tagged ISO waits for the tagged image build" grep -q 'workflow_run:' "$REPO/.github/workflows/iso.yml"
  # shellcheck disable=SC2016  # literal workflow text
  check "installed systems always follow latest for updates" grep -q 'IMAGE_REF="ghcr.io/$owner/${{ matrix.name }}:latest"' "$REPO/.github/workflows/iso.yml"
  check "ISO image tag is not hard-coded to latest" bash -c "! grep -q 'matrix.name }}:latest\$' '$REPO/.github/workflows/iso.yml'"
fi

if [[ $fail -ne 0 ]]; then echo "SMOKE FAILED"; exit 1; fi
echo "SMOKE OK"
