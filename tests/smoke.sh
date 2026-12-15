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

if [[ $fail -ne 0 ]]; then echo "SMOKE FAILED"; exit 1; fi
echo "SMOKE OK"
