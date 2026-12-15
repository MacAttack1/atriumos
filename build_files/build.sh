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
dnf5 install -y gamescope python3-pygame

systemctl enable inputplumber.service

# --- Gaming session -----------------------------------------------------------
systemctl enable atrium-autologin-init.service
# Steam must never pop up on its own; Plan 2 starts it hidden from the session.
rm -f /etc/xdg/autostart/steam.desktop

# --- Variant --------------------------------------------------------------------
echo "VARIANT=${VARIANT:-standard}" >> /usr/share/atriumos/release
