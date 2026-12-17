#!/usr/bin/env bats

HELPER="$BATS_TEST_DIRNAME/../system_files/usr/libexec/atrium/session-select-root"

setup() {
  export ATRIUM_SDDM_CONF_DIR="$BATS_TEST_TMPDIR/sddm.conf.d"
  export ATRIUM_PLM_CONF_DIR="$BATS_TEST_TMPDIR/plasmalogin.conf.d"
  export ATRIUM_NO_RESTART=1
  export ATRIUM_LOCK_FILE="$BATS_TEST_TMPDIR/default.lock"
  CONF="$ATRIUM_SDDM_CONF_DIR/zz-atrium-autologin.conf"
  PLM_CONF="$ATRIUM_PLM_CONF_DIR/zz-atrium-autologin.conf"
}

@test "gaming writes atrium session" {
  run "$HELPER" gaming deck
  [ "$status" -eq 0 ]
  grep -qx 'Session=atrium-gaming.desktop' "$CONF"
  grep -qx 'User=deck' "$CONF"
  grep -qx 'Relogin=true' "$CONF"
  grep -qx '\[Autologin\]' "$CONF"
}

@test "desktop writes plasma session" {
  run "$HELPER" desktop deck
  [ "$status" -eq 0 ]
  grep -qx 'Session=plasma.desktop' "$CONF"
}

@test "bad mode exits 2 and leaves file unchanged" {
  mkdir -p "$ATRIUM_SDDM_CONF_DIR"
  printf 'sentinel\n' > "$CONF"
  run "$HELPER" steam deck
  [ "$status" -eq 2 ]
  [ "$(cat "$CONF")" = "sentinel" ]
}

@test "empty user exits 2" {
  run "$HELPER" gaming ""
  [ "$status" -eq 2 ]
  [ ! -e "$CONF" ]
}

@test "user with newline or bracket is rejected" {
  run "$HELPER" gaming $'deck\nSession=evil'
  [ "$status" -eq 2 ]
  [ ! -e "$CONF" ]
}

@test "pkexec caller overrides user argument" {
  PKEXEC_UID="$(id -u)" run "$HELPER" gaming someone-else
  [ "$status" -eq 0 ]
  grep -qx "User=$(id -un)" "$CONF"
}

@test "repeated calls are idempotent" {
  "$HELPER" gaming deck
  first="$(cat "$CONF")"
  "$HELPER" gaming deck
  [ "$(cat "$CONF")" = "$first" ]
  [ "$(find "$ATRIUM_SDDM_CONF_DIR" -type f | wc -l)" -eq 1 ]
}

@test "unknown pkexec caller uid exits 2" {
  PKEXEC_UID=987654 run "$HELPER" gaming deck
  [ "$status" -eq 2 ]
  [ ! -e "$CONF" ]
}

@test "a second switch while one is running is ignored" {
  export ATRIUM_LOCK_FILE="$BATS_TEST_TMPDIR/switch.lock"
  exec 9>"$ATRIUM_LOCK_FILE"
  flock 9
  run timeout 5 "$HELPER" desktop deck
  exec 9>&-
  [ "$status" -eq 0 ]
  [ ! -e "$CONF" ]
}

# Fedora 44+ replaced SDDM with Plasma Login Manager, which reads plasmalogin.conf.d.
@test "gaming also writes Plasma Login Manager autologin" {
  run "$HELPER" gaming deck
  [ "$status" -eq 0 ]
  grep -qx '\[Autologin\]' "$PLM_CONF"
  grep -qx 'User=deck' "$PLM_CONF"
  grep -qx 'Session=atrium-gaming.desktop' "$PLM_CONF"
  grep -qx 'Relogin=true' "$PLM_CONF"
}

@test "desktop switch updates Plasma Login Manager too" {
  "$HELPER" gaming deck
  run "$HELPER" desktop deck
  [ "$status" -eq 0 ]
  grep -qx 'Session=plasma.desktop' "$PLM_CONF"
  [ "$(find "$ATRIUM_PLM_CONF_DIR" -type f | wc -l)" -eq 1 ]
}
