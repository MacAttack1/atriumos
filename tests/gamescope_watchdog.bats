#!/usr/bin/env bats

WATCHDOG="$BATS_TEST_DIRNAME/../system_files/usr/libexec/atrium/gamescope-watchdog"

setup() {
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  COUNT="$BATS_TEST_TMPDIR/count"
  : > "$COUNT"
  # Fake xprop: first call succeeds, later calls hang (timeout kills them).
  cat > "$BATS_TEST_TMPDIR/bin/xprop" <<EOF
#!/usr/bin/env bash
echo x >> "$COUNT"
if [[ \$(wc -l < "$COUNT") -eq 1 ]]; then exit 0; fi
sleep 10
EOF
  # Fake xprop that never succeeds.
  printf '#!/usr/bin/env bash\nsleep 10\n' > "$BATS_TEST_TMPDIR/bin/xprop-bad"
  chmod +x "$BATS_TEST_TMPDIR/bin/"*
  sleep 60 &
  TARGET=$!
}

teardown() {
  kill -KILL "$TARGET" 2>/dev/null || true
}

@test "kills the target after one success then three hangs" {
  ATRIUM_XPROP="$BATS_TEST_TMPDIR/bin/xprop" ATRIUM_WATCHDOG_INTERVAL=0.2 ATRIUM_WATCHDOG_TIMEOUT=0.2 \
    run timeout 15 "$WATCHDOG" "$TARGET"
  [ "$status" -eq 0 ]
  run kill -0 "$TARGET"
  [ "$status" -ne 0 ]
}

@test "never kills when xprop never succeeded" {
  ATRIUM_XPROP="$BATS_TEST_TMPDIR/bin/xprop-bad" ATRIUM_WATCHDOG_INTERVAL=0.2 ATRIUM_WATCHDOG_TIMEOUT=0.2 \
    run timeout 3 "$WATCHDOG" "$TARGET"
  [ "$status" -eq 124 ]
  kill -0 "$TARGET"
}

@test "exits when the target is gone" {
  kill -KILL "$TARGET"; wait "$TARGET" 2>/dev/null || true
  ATRIUM_XPROP="$BATS_TEST_TMPDIR/bin/xprop" ATRIUM_WATCHDOG_INTERVAL=0.2 ATRIUM_WATCHDOG_TIMEOUT=0.2 \
    run timeout 5 "$WATCHDOG" "$TARGET"
  [ "$status" -eq 0 ]
}

@test "records a hang timestamp when it kills, keeping at most 3" {
  export HOME="$BATS_TEST_TMPDIR/home"
  mkdir -p "$HOME/.local/state/atrium"
  printf '1\n2\n3\n' > "$HOME/.local/state/atrium/hangs"
  XDG_STATE_HOME="" ATRIUM_XPROP="$BATS_TEST_TMPDIR/bin/xprop" ATRIUM_WATCHDOG_INTERVAL=0.2 ATRIUM_WATCHDOG_TIMEOUT=0.2 \
    run timeout 15 "$WATCHDOG" "$TARGET"
  [ "$status" -eq 0 ]
  [ "$(wc -l < "$HOME/.local/state/atrium/hangs")" -eq 3 ]
  last=$(tail -n 1 "$HOME/.local/state/atrium/hangs")
  [ $(( $(date +%s) - last )) -lt 30 ]
}
