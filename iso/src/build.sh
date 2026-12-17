#!/usr/bin/env bash
# Turns an AtriumOS image into the live USB environment for the installer ISO.
# Adapted from Titanoboa's Bazzite example (github.com/ublue-os/titanoboa).
# IMAGE_REF is the AtriumOS image the installer downloads and installs.
set -exo pipefail

: "${IMAGE_REF:?IMAGE_REF must name the AtriumOS image to install}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source /etc/os-release

mkdir -p "$(realpath /root)"

# The live session is a normal KDE desktop with an "Install" icon, not Gaming Mode.
systemctl disable atrium-autologin-init.service

# --- Live boot support -------------------------------------------------------------
dnf5 install -y dracut-live livesys-scripts
kernel=$(rpm -q --queryformat '%{evr}.%{arch}' kernel-core)
DRACUT_NO_XATTR=1 dracut -v --force --zstd --reproducible --no-hostonly \
  --add "dmsquash-live dmsquash-live-autooverlay" \
  "/usr/lib/modules/${kernel}/initramfs.img" "${kernel}"
sed -i 's/^livesys_session=.*/livesys_session=kde/' /etc/sysconfig/livesys
systemctl enable livesys.service livesys-late.service

# --- Installer (Anaconda) ------------------------------------------------------------
dnf5 install -y --allowerasing anaconda-live libblockdev-{btrfs,lvm,dm} firefox
mkdir -p /var/lib/rpm-state  # needed by the Anaconda web UI

# On image-based systems /mnt is a symlink to /var/mnt. Anaconda before 46.12 runs
# "systemd-tmpfiles --root=/mnt/sysroot" without resolving it, and systemd-tmpfiles
# refuses a symlinked root (exit 73), failing every install (fixed upstream in
# rhinstaller/anaconda 2312ca938). The live session doesn't need the symlink.
if [ -L /mnt ]; then
  rm /mnt
  mkdir /mnt
fi

mkdir -p /etc/anaconda/profile.d
cat > /etc/anaconda/profile.d/atriumos.conf <<EOF
[Profile]
profile_id = atriumos

[Profile Detection]
os_id = ${ID}

[Bootloader]
efi_dir = fedora
menu_auto_hide = True

[Storage]
default_scheme = BTRFS
btrfs_compression = zstd:1

[User Interface]
hidden_spokes =
    PasswordSpoke
hidden_webui_pages =
    root-password

[Localization]
use_geolocation = False
EOF

echo "AtriumOS ${VERSION_ID}" > /etc/system-release

# Install AtriumOS from the registry, so the installed system updates from there too.
cat >> /usr/share/anaconda/interactive-defaults.ks <<EOF

ostreecontainer --url=${IMAGE_REF} --transport=registry --no-signature-verification
EOF

# --- What image-builder / Titanoboa expects ------------------------------------------
dnf5 install -y grub2-efi-x64-cdboot xorriso isomd5sum
mkdir -p /boot/efi
cp -av /usr/lib/efi/*/*/EFI /boot/efi/

rm -f /etc/localtime
systemd-firstboot --timezone UTC

# The live root is an overlay on a small tmpfs; give /var/tmp room for the install.
rm -rf /var/tmp
mkdir -p /var/tmp
cat > /etc/systemd/system/var-tmp.mount <<'EOF'
[Unit]
Description=Larger tmpfs for /var/tmp on the live system

[Mount]
What=tmpfs
Where=/var/tmp
Type=tmpfs
Options=size=50%%,nr_inodes=1m

[Install]
WantedBy=local-fs.target
EOF
systemctl enable var-tmp.mount

mkdir -p /usr/lib/bootc-image-builder
cp "$SRC/iso.yaml" /usr/lib/bootc-image-builder/iso.yaml
