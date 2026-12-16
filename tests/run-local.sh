#!/usr/bin/env bash
# Every check that runs without a container runtime. CI runs this before building images.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== shellcheck"
mapfile -t scripts < <(grep -rlE '^#!/usr/bin/env bash|^#!/bin/bash' build_files system_files tests iso 2>/dev/null || true)
shellcheck -x "${scripts[@]}"

if compgen -G "tests/*.bats" >/dev/null; then
  echo "== bats"
  bats tests/*.bats
fi

if [[ -d tests/placeholder ]]; then
  echo "== pytest"
  PYTHONDONTWRITEBYTECODE=1 python3 -m pytest -q -p no:cacheprovider tests/placeholder
fi

mapfile -t desktops < <(find system_files -name '*.desktop' -type f)
if [[ ${#desktops[@]} -gt 0 ]]; then
  echo "== desktop-file-validate"
  desktop-file-validate "${desktops[@]}"
fi

echo "== smoke (source tree)"
tests/smoke.sh --root system_files

echo "ALL LOCAL CHECKS PASSED"
