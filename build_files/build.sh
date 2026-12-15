#!/usr/bin/env bash
# Runs once inside the image build. Package installs and service setup go here.
set -euxo pipefail

echo "Building AtriumOS (${VARIANT:-standard})"

# --- Gaming packages ----------------------------------------------------------
# InputPlumber reads handheld controls (Steam Deck, Legion Go S) without Steam.
# Prefer Fedora's own package; fall back to the Universal Blue COPR, then
# disable that COPR so it is not left enabled in the shipped image.
if ! dnf5 install -y inputplumber; then
  dnf5 -y copr enable ublue-os/packages
  dnf5 install -y inputplumber
  dnf5 -y copr disable ublue-os/packages
fi
dnf5 install -y gamescope python3-pygame

systemctl enable inputplumber.service

# --- Gaming session -----------------------------------------------------------
systemctl enable atrium-autologin-init.service
# Steam must never pop up on its own; Plan 2 starts it hidden from the session.
rm -f /etc/xdg/autostart/steam.desktop

# --- Variant --------------------------------------------------------------------
echo "VARIANT=${VARIANT:-standard}" >> /usr/share/atriumos/release
