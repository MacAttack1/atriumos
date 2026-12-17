#!/usr/bin/env bash
# Runs once inside the image build. Package installs and service setup go here.
set -euxo pipefail

echo "Building AtriumOS (${VARIANT:-standard})"

# --- Gaming packages ----------------------------------------------------------
# InputPlumber reads handheld controls (Steam Deck, Legion Go S) without Steam.
# Not in Fedora's repos. Try the upstream COPR first, then Bazzite's, and leave
# neither enabled in the shipped image.
inputplumber_installed=0
for copr in shadowblip/InputPlumber ublue-os/bazzite; do
  dnf5 -y copr enable "$copr"
  if dnf5 install -y inputplumber; then inputplumber_installed=1; fi
  dnf5 -y copr disable "$copr"
  [[ $inputplumber_installed == 1 ]] && break
done
if [[ $inputplumber_installed != 1 ]]; then
  echo "InputPlumber is not available for this Fedora release from any known source" >&2
  exit 1
fi
dnf5 install -y gamescope kdialog xprop brightnessctl

# Valve's speaker tuning for the Steam Deck (filter chains matched to the Deck's sound card).
# Built by Bazzite; its noise-suppression dependency comes from Audinux, as in Bazzite's own
# Deck build. Leave both COPRs disabled in the shipped image.
dnf5 -y copr enable ublue-os/bazzite
dnf5 -y copr enable ycollet/audinux
dnf5 install -y ladspa-noise-suppression-for-voice steamdeck-dsp
dnf5 -y copr disable ycollet/audinux
dnf5 -y copr disable ublue-os/bazzite

# Steam is in RPM Fusion nonfree (which requires the free release too). Enable them only
# when the enabled repos can't already provide it.
if ! dnf5 install -y steam; then
  fedora_release=$(rpm -E %fedora)
  dnf5 install -y \
    "https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-${fedora_release}.noarch.rpm" \
    "https://mirrors.rpmfusion.org/nonfree/fedora/rpmfusion-nonfree-release-${fedora_release}.noarch.rpm"
  dnf5 install -y steam
fi

systemctl enable inputplumber.service

# --- Launcher ---------------------------------------------------------------------
# Chromium/Electron runtime libraries; ones the base already has are no-ops.
dnf5 install -y gtk3 nss nspr atk at-spi2-atk at-spi2-core cups-libs alsa-lib \
  libXScrnSaver libXtst libdrm mesa-libgbm libxkbcommon libxshmfence
# Electron's sandbox helper must be setuid root (the Containerfile copies the app in first).
chown root:root /usr/lib/atrium/launcher/chrome-sandbox
chmod 4755 /usr/lib/atrium/launcher/chrome-sandbox

# --- Gaming session -----------------------------------------------------------
systemctl enable atrium-autologin-init.service
# Steam must never pop up on its own (the package may ship an autostart entry);
# the launcher starts it hidden. Keep this after the steam install.
rm -f /etc/xdg/autostart/steam.desktop

# --- OS updates ---------------------------------------------------------------
# Updates download in the background and apply on the restart the user chooses.
# Fedora's own timer runs `bootc upgrade --apply`, which reboots on its own: never allow it.
systemctl mask bootc-fetch-apply-updates.timer
systemctl enable atrium-update.timer

# --- Variant --------------------------------------------------------------------
echo "VARIANT=${VARIANT:-standard}" >> /usr/share/atriumos/release

# --- Branding -------------------------------------------------------------------------
# The base calls itself "Fedora Remix". Desktop, installer, boot menu and About screen
# all read this file. VERSION_ID stays the Fedora release: dnf uses it to find updates.
fedora_version=$(rpm -E %fedora)
cat > /usr/lib/os-release <<OSR
NAME="AtriumOS"
VERSION="0.1.0 (Fedora ${fedora_version} base)"
ID=atriumos
ID_LIKE="fedora"
VERSION_ID=${fedora_version}
PRETTY_NAME="AtriumOS 0.1.0"
ANSI_COLOR="0;38;2;94;156;255"
LOGO=atriumos
HOME_URL="https://github.com/MacAttack1/atriumos"
BUG_REPORT_URL="https://github.com/MacAttack1/atriumos/issues"
DEFAULT_HOSTNAME="atriumos"
OSR
ln -sf ../usr/lib/os-release /etc/os-release
