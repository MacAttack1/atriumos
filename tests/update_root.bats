#!/usr/bin/env bats

HELPER="$BATS_TEST_DIRNAME/../system_files/usr/libexec/atrium/update-root"

setup() {
  export ATRIUM_UPDATE_LOCK="$BATS_TEST_TMPDIR/update.lock"
  export ATRIUM_BOOTC="$BATS_TEST_TMPDIR/bootc"
  export BOOTC_LOG="$BATS_TEST_TMPDIR/bootc.log"
  cat > "$ATRIUM_BOOTC" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >> "$BOOTC_LOG"
[[ -n "${FAKE_SLEEP:-}" && "$1" == upgrade ]] && exec sleep "$FAKE_SLEEP"
if [[ -n "${FAKE_FAIL:-}" && "$1" == upgrade ]]; then
  echo "dial tcp: lookup ghcr.io: no such host" >&2
  exit "$FAKE_FAIL"
fi
[[ "$1" == status ]] && echo '{"status":{}}'
exit 0
FAKE
  chmod +x "$ATRIUM_BOOTC"
}

@test "status passes bootc status --json through" {
  run "$HELPER" status
  [ "$status" -eq 0 ]
  [ "$output" = '{"status":{}}' ]
  [ "$(cat "$BOOTC_LOG")" = "status --json" ]
}

@test "check runs upgrade --check --quiet, then status --json" {
  run "$HELPER" check
  [ "$status" -eq 0 ]
  [ "$(sed -n 1p "$BOOTC_LOG")" = "upgrade --check --quiet" ]
  [ "$(sed -n 2p "$BOOTC_LOG")" = "status --json" ]
}

@test "download runs upgrade --quiet and never --apply" {
  run "$HELPER" download
  [ "$status" -eq 0 ]
  [ "$(sed -n 1p "$BOOTC_LOG")" = "upgrade --quiet" ]
  [ "$(sed -n 2p "$BOOTC_LOG")" = "status --json" ]
  run grep -q -- '--apply' "$BOOTC_LOG"
  [ "$status" -eq 1 ]
}

@test "bad verb exits 2 and does not call bootc" {
  run "$HELPER" apply
  [ "$status" -eq 2 ]
  [ ! -e "$BOOTC_LOG" ]
}

@test "missing verb exits 2" {
  run "$HELPER"
  [ "$status" -eq 2 ]
}

@test "busy lock exits 3 and does not call bootc" {
  exec 8>"$ATRIUM_UPDATE_LOCK"
  flock -n 8
  run "$HELPER" download
  [ "$status" -eq 3 ]
  [[ "$output" == *"update already in progress"* ]]
  [ ! -e "$BOOTC_LOG" ]
}

@test "bootc failure passes exit code and stderr through" {
  FAKE_FAIL=7 run "$HELPER" download
  [ "$status" -eq 7 ]
  [[ "$output" == *"no such host"* ]]
  [ "$(wc -l < "$BOOTC_LOG")" -eq 1 ]
}

@test "a bootc that hangs is stopped as root and exits 124 (timeout inside the helper)" {
  SECONDS=0
  FAKE_SLEEP=30 ATRIUM_UPDATE_TIMEOUT=1 run "$HELPER" check
  [ "$status" -eq 124 ]
  [ "$SECONDS" -lt 10 ]
}

@test "each verb has its own limit: status 30 s, check 120 s, download 30 min" {
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  cat > "$BATS_TEST_TMPDIR/bin/timeout" <<EOF
#!/usr/bin/env bash
echo "\$1 \$2 \$3 \$5" >> "$BATS_TEST_TMPDIR/timeout.log"
shift 3
exec "\$@"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/timeout"
  for verb in status check download; do
    PATH="$BATS_TEST_TMPDIR/bin:$PATH" run "$HELPER" "$verb"
    [ "$status" -eq 0 ]
  done
  [ "$(cat "$BATS_TEST_TMPDIR/timeout.log")" = "$(printf '%s\n' '-k 30 30 status' '-k 30 120 upgrade' '-k 30 30 status' '-k 30 1800 upgrade' '-k 30 30 status')" ]
}
