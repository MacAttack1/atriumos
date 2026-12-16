#!/usr/bin/env bats
# The user-facing switcher: asks before leaving the KDE desktop.

SWITCH="$BATS_TEST_DIRNAME/../system_files/usr/bin/atrium-session-select"

setup() {
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  printf '#!/usr/bin/env bash\necho "$@" > "%s/pkexec.args"\n' "$BATS_TEST_TMPDIR" > "$BATS_TEST_TMPDIR/bin/pkexec"
  chmod +x "$BATS_TEST_TMPDIR/bin/pkexec"
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
}

fake_kdialog() {  # fake_kdialog EXIT_CODE
  printf '#!/usr/bin/env bash\ntouch "%s/asked"\nexit %s\n' "$BATS_TEST_TMPDIR" "$1" > "$BATS_TEST_TMPDIR/bin/kdialog"
  chmod +x "$BATS_TEST_TMPDIR/bin/kdialog"
}

@test "from the KDE desktop, cancelling the warning keeps you there" {
  fake_kdialog 2
  XDG_CURRENT_DESKTOP=KDE run "$SWITCH" gaming
  [ "$status" -eq 0 ]
  [ -e "$BATS_TEST_TMPDIR/asked" ]
  [ ! -e "$BATS_TEST_TMPDIR/pkexec.args" ]
}

@test "from the KDE desktop, continuing switches to gaming" {
  fake_kdialog 0
  XDG_CURRENT_DESKTOP=KDE run "$SWITCH" gaming
  grep -q "session-select-root gaming" "$BATS_TEST_TMPDIR/pkexec.args"
}

@test "switching to desktop from Gaming Mode does not ask" {
  fake_kdialog 2
  XDG_CURRENT_DESKTOP=gamescope run "$SWITCH" desktop
  [ ! -e "$BATS_TEST_TMPDIR/asked" ]
  grep -q "session-select-root desktop" "$BATS_TEST_TMPDIR/pkexec.args"
}

@test "bad mode exits 2" {
  run "$SWITCH" steam
  [ "$status" -eq 2 ]
}
