#!/usr/bin/env bats

WRAPPER="$BATS_TEST_DIRNAME/../system_files/usr/bin/atrium-launcher"

setup() {
  mkdir -p "$BATS_TEST_TMPDIR/bin" "$BATS_TEST_TMPDIR/run"
  cat > "$BATS_TEST_TMPDIR/bin/electron" <<EOF
#!/usr/bin/env bash
printf "%s\\n" "\$*" > "$BATS_TEST_TMPDIR/electron.args"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/electron"
}

@test "writes gamescope's DISPLAY for the watchdog, then starts Electron with the X11 flags" {
  DISPLAY=:5 XDG_RUNTIME_DIR="$BATS_TEST_TMPDIR/run" ATRIUM_ELECTRON="$BATS_TEST_TMPDIR/bin/electron" run "$WRAPPER" --extra
  [ "$status" -eq 0 ]
  [ "$(cat "$BATS_TEST_TMPDIR/run/atrium/gamescope-display")" = ":5" ]
  [ "$(cat "$BATS_TEST_TMPDIR/electron.args")" = "--ozone-platform=x11 --enable-features=UseOzonePlatform --enable-transparent-visuals --extra" ]
}

@test "still starts Electron when the runtime dir is not writable" {
  DISPLAY=:5 XDG_RUNTIME_DIR=/nonexistent/run ATRIUM_ELECTRON="$BATS_TEST_TMPDIR/bin/electron" run "$WRAPPER"
  [ "$status" -eq 0 ]
  [ -e "$BATS_TEST_TMPDIR/electron.args" ]
}
