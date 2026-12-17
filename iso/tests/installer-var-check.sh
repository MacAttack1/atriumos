#!/usr/bin/env bash
# Runs, inside a live image, the step where the installer pre-creates /var/home on the
# target ("systemd-tmpfiles ... --root=/mnt/sysroot --prefix=/var/home"). It failed with
# code 73 on real installs. The image's own tmpfiles.d stands in for the target's.
# Usage: installer-var-check.sh <image>
set -euo pipefail
image=${1:?usage: installer-var-check.sh <image>}

podman run --rm --entrypoint /bin/bash "$image" -c '
  set -u
  mkdir -p /mnt/sysroot/usr/lib /mnt/sysroot/var
  cp -a /usr/lib/tmpfiles.d /mnt/sysroot/usr/lib/
  systemd-tmpfiles --create --boot --root=/mnt/sysroot --prefix=/var/home
  rc=$?
  echo "systemd-tmpfiles exit code: $rc (/mnt is $(stat -c %F /mnt))"
  [ "$rc" -eq 0 ] || [ "$rc" -eq 65 ]
'
