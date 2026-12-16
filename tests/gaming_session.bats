#!/usr/bin/env bats

SESSION="$BATS_TEST_DIRNAME/../system_files/usr/bin/atrium-gaming-session"

setup() {
  export HOME="$BATS_TEST_TMPDIR/home"
  unset XDG_STATE_HOME
  mkdir -p "$HOME" "$BATS_TEST_TMPDIR/bin"
  STARTS="$HOME/.local/state/atrium/session-starts"

  # Fake gamescope: record its arguments.
  cat > "$BATS_TEST_TMPDIR/bin/fake-gamescope" <<EOF
#!/usr/bin/env bash
printf "%s\\n" "\$*" > "$BATS_TEST_TMPDIR/gamescope.args"
EOF
  # Fake session switcher on PATH: record its arguments.
  cat > "$BATS_TEST_TMPDIR/bin/atrium-session-select" <<EOF
#!/usr/bin/env bash
echo "\$@" > "$BATS_TEST_TMPDIR/select.args"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/"*
  export ATRIUM_GAMESCOPE="$BATS_TEST_TMPDIR/bin/fake-gamescope"
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
  export ATRIUM_DESKTOP_FALLBACK=/bin/true
  # Harmless fake watchdog so tests never spawn the real one.
  cat > "$BATS_TEST_TMPDIR/bin/fake-watchdog" <<EOF
#!/usr/bin/env bash
echo "\$@" > "$BATS_TEST_TMPDIR/watchdog.args"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/fake-watchdog"
  export ATRIUM_WATCHDOG="$BATS_TEST_TMPDIR/bin/fake-watchdog"
}

seed_starts() {  # seed_starts SECONDS_AGO...
  mkdir -p "$(dirname "$STARTS")"
  : > "$STARTS"
  local now; now=$(date +%s)
  for ago in "$@"; do echo $((now - ago)) >> "$STARTS"; done
}

@test "launches gamescope with launcher" {
  run "$SESSION"
  [ "$status" -eq 0 ]
  grep -q -- '-- /usr/bin/atrium-launcher' "$BATS_TEST_TMPDIR/gamescope.args"
  [ ! -e "$BATS_TEST_TMPDIR/select.args" ]
}

@test "a stale gamescope display file from an earlier session is removed before the watchdog starts" {
  mkdir -p "$BATS_TEST_TMPDIR/run/atrium"
  echo ":9" > "$BATS_TEST_TMPDIR/run/atrium/gamescope-display"
  XDG_RUNTIME_DIR="$BATS_TEST_TMPDIR/run" run "$SESSION"
  [ "$status" -eq 0 ]
  [ ! -e "$BATS_TEST_TMPDIR/run/atrium/gamescope-display" ]
}

@test "three starts within 60s falls back to desktop" {
  seed_starts 40 20
  run "$SESSION"
  [ "$(cat "$BATS_TEST_TMPDIR/select.args")" = "desktop" ]
  [ ! -e "$BATS_TEST_TMPDIR/gamescope.args" ]
  [ ! -s "$STARTS" ]
}

@test "old starts don't trigger fallback" {
  seed_starts 200 130
  run "$SESSION"
  [ -e "$BATS_TEST_TMPDIR/gamescope.args" ]
  [ ! -e "$BATS_TEST_TMPDIR/select.args" ]
}

@test "only the last 3 starts are kept" {
  seed_starts 900 800 700 600 500
  run "$SESSION"
  [ "$(wc -l < "$STARTS")" -eq 3 ]
}

@test "garbage in starts file does not stop the session" {
  mkdir -p "$(dirname "$STARTS")"
  printf 'not-a-number\n\n' > "$STARTS"
  run "$SESSION"
  [ -e "$BATS_TEST_TMPDIR/gamescope.args" ]
}

@test "if the desktop switch fails, start plasma directly instead of looping" {
  printf '#!/usr/bin/env bash\nexit 1\n' > "$BATS_TEST_TMPDIR/bin/atrium-session-select"
  printf '#!/usr/bin/env bash\ntouch "%s/plasma.started"\n' "$BATS_TEST_TMPDIR" > "$BATS_TEST_TMPDIR/bin/fake-plasma"
  chmod +x "$BATS_TEST_TMPDIR/bin/"*
  export ATRIUM_DESKTOP_FALLBACK="$BATS_TEST_TMPDIR/bin/fake-plasma"
  seed_starts 40 20
  run "$SESSION"
  [ -e "$BATS_TEST_TMPDIR/plasma.started" ]
  [ ! -e "$BATS_TEST_TMPDIR/gamescope.args" ]
}

@test "a session that runs normally resets the crash counter" {
  printf '#!/usr/bin/env bash\nsleep 3\n' > "$BATS_TEST_TMPDIR/bin/fake-gamescope"
  chmod +x "$BATS_TEST_TMPDIR/bin/fake-gamescope"
  seed_starts 30
  ATRIUM_STABLE_SECS=1 run "$SESSION"
  [ ! -s "$STARTS" ]
}

@test "a session that crashes before the timer does not reset the crash counter" {
  printf '#!/usr/bin/env bash\nexit 1\n' > "$BATS_TEST_TMPDIR/bin/fake-gamescope"
  chmod +x "$BATS_TEST_TMPDIR/bin/fake-gamescope"
  seed_starts 30
  ATRIUM_STABLE_SECS=1 run "$SESSION"
  sleep 2
  [ "$(wc -l < "$STARTS")" -eq 2 ]
}

@test "gamescope gets -e and the hide-cursor delay" {
  run "$SESSION"
  grep -q -- '^-e --hide-cursor-delay 3000 -- ' "$BATS_TEST_TMPDIR/gamescope.args"
}

@test "the watchdog is started with the session pid" {
  run "$SESSION"
  sleep 0.5
  [[ $(cat "$BATS_TEST_TMPDIR/watchdog.args") =~ ^[0-9]+$ ]]
}

seed_hangs() {  # seed_hangs SECONDS_AGO...
  mkdir -p "$(dirname "$HANGS")"
  : > "$HANGS"
  local now; now=$(date +%s)
  for ago in "$@"; do echo $((now - ago)) >> "$HANGS"; done
}

@test "two recent hangs fall back to desktop and clear hangs and starts" {
  HANGS="$HOME/.local/state/atrium/hangs"
  seed_starts 5
  seed_hangs 300 100
  run "$SESSION"
  [ "$(cat "$BATS_TEST_TMPDIR/select.args")" = "desktop" ]
  [ ! -e "$BATS_TEST_TMPDIR/gamescope.args" ]
  [ ! -s "$HANGS" ]
  [ ! -s "$STARTS" ]
}

@test "one recent hang does not fall back" {
  HANGS="$HOME/.local/state/atrium/hangs"
  seed_hangs 100
  run "$SESSION"
  [ -e "$BATS_TEST_TMPDIR/gamescope.args" ]
  [ ! -e "$BATS_TEST_TMPDIR/select.args" ]
}

@test "two old hangs do not fall back" {
  HANGS="$HOME/.local/state/atrium/hangs"
  seed_hangs 900 700
  run "$SESSION"
  [ -e "$BATS_TEST_TMPDIR/gamescope.args" ]
  [ ! -e "$BATS_TEST_TMPDIR/select.args" ]
}

@test "the stable-session timer leaves hangs untouched" {
  HANGS="$HOME/.local/state/atrium/hangs"
  printf '#!/usr/bin/env bash\nsleep 3\n' > "$BATS_TEST_TMPDIR/bin/fake-gamescope"
  chmod +x "$BATS_TEST_TMPDIR/bin/fake-gamescope"
  seed_hangs 100
  ATRIUM_STABLE_SECS=1 run "$SESSION"
  [ "$(wc -l < "$HANGS")" -eq 1 ]
}
