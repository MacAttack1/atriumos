#!/usr/bin/env bash
# NVIDIA layer for AtriumOS. Mirrors Universal Blue Aurora's nvidia-open build:
#   1. replace the base kernel with the one the signed NVIDIA kmods were built for
#   2. run Universal Blue's nvidia-install.sh (driver, kmod, container toolkit)
#   3. rebuild the initramfs for that kernel
set -euxo pipefail

# --- 1. Kernel swap --------------------------------------------------------------
KERNEL_PKGS_ORIG=(kernel kernel-{core,modules,modules-core,modules-extra,tools-libs,tools})
installed_orig=()
for p in "${KERNEL_PKGS_ORIG[@]}"; do rpm -q "$p" >/dev/null 2>&1 && installed_orig+=("$p"); done
rpm --erase --noscripts --nodeps "${installed_orig[@]}"
rm -rf /usr/lib/modules

# Skip the kernel-install hooks (rpm-ostree, dracut) while installing; dracut runs below.
cd /usr/lib/kernel/install.d
mv 05-rpmostree.install 05-rpmostree.install.bak
mv 50-dracut.install 50-dracut.install.bak
printf '#!/bin/sh\nexit 0\n' > 05-rpmostree.install
printf '#!/bin/sh\nexit 0\n' > 50-dracut.install
chmod +x 05-rpmostree.install 50-dracut.install
dnf5 -y install \
  /tmp/kernel-rpms/kernel-[0-9]*.rpm \
  /tmp/kernel-rpms/kernel-core-*.rpm \
  /tmp/kernel-rpms/kernel-modules-*.rpm
mv -f 05-rpmostree.install.bak 05-rpmostree.install
mv -f 50-dracut.install.bak 50-dracut.install
cd /

dnf5 -y install python3-dnf-plugin-versionlock || true
dnf5 versionlock add kernel kernel-core kernel-modules kernel-modules-core kernel-modules-extra || true

# Public key the kmods are signed with; enrolled once with `ujust enroll-secure-boot-key`.
mkdir -p /etc/pki/akmods/certs
curl -fsSL --retry 3 \
  "https://github.com/ublue-os/akmods/raw/refs/heads/main/certs/public_key.der" \
  -o /etc/pki/akmods/certs/akmods-ublue.der

# --- 2. NVIDIA driver --------------------------------------------------------------
# MULTILIB=1 keeps the 32-bit NVIDIA libraries that Steam and most Proton games need.
IMAGE_NAME=kinoite AKMODNV_PATH=/tmp/rpms/nvidia MULTILIB=1 \
  /tmp/rpms/nvidia/ublue-os/nvidia-install.sh
rm -f /usr/share/vulkan/icd.d/nouveau_icd.*.json
ln -sf libnvidia-ml.so.1 /usr/lib64/libnvidia-ml.so

# --- 3. Initramfs ---------------------------------------------------------------------
KERNEL_VERSION=$(rpm -q --queryformat '%{evr}.%{arch}' kernel-core)
DRACUT_NO_XATTR=1 dracut --kver "$KERNEL_VERSION" --reproducible --force \
  "/usr/lib/modules/$KERNEL_VERSION/initramfs.img"
chmod 0600 "/usr/lib/modules/$KERNEL_VERSION/initramfs.img"

sed -i 's/^VARIANT=.*/VARIANT=nvidia/' /usr/share/atriumos/release
