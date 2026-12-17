#!/usr/bin/env bats

INIT="$BATS_TEST_DIRNAME/../system_files/usr/libexec/atrium/autologin-init"

setup() {
  export ATRIUM_SDDM_CONF_DIR="$BATS_TEST_TMPDIR/sddm.conf.d"
  export ATRIUM_PLM_CONF_DIR="$BATS_TEST_TMPDIR/plasmalogin.conf.d"
  export ATRIUM_SESSION_SELECT_ROOT="$BATS_TEST_DIRNAME/../system_files/usr/libexec/atrium/session-select-root"
  export ATRIUM_PASSWD="$BATS_TEST_TMPDIR/passwd"
  export ATRIUM_LOCK_FILE="$BATS_TEST_TMPDIR/switch.lock"
  CONF="$ATRIUM_SDDM_CONF_DIR/zz-atrium-autologin.conf"
  PLM_CONF="$ATRIUM_PLM_CONF_DIR/zz-atrium-autologin.conf"
}

@test "picks lowest human uid" {
  cat > "$ATRIUM_PASSWD" <<'EOF'
root:x:0:0:root:/root:/bin/bash
nobody:x:65534:65534:Kernel Overflow User:/:/sbin/nologin
colby:x:1001:1001::/home/colby:/bin/bash
anna:x:1000:1000::/home/anna:/bin/bash
svc:x:1002:1002::/home/svc:/sbin/nologin
EOF
  run "$INIT"
  [ "$status" -eq 0 ]
  grep -qx 'User=anna' "$CONF"
  grep -qx 'Session=atrium-gaming.desktop' "$CONF"
}

@test "nologin user with lowest uid is skipped" {
  cat > "$ATRIUM_PASSWD" <<'EOF'
svc:x:1000:1000::/home/svc:/usr/bin/false
colby:x:1001:1001::/home/colby:/bin/bash
EOF
  run "$INIT"
  grep -qx 'User=colby' "$CONF"
}

@test "no human user writes nothing" {
  cat > "$ATRIUM_PASSWD" <<'EOF'
root:x:0:0:root:/root:/bin/bash
nobody:x:65534:65534::/:/sbin/nologin
EOF
  run "$INIT"
  [ "$status" -eq 0 ]
  [ ! -e "$CONF" ]
}

@test "every boot resets an existing config to gaming and keeps its user" {
  mkdir -p "$ATRIUM_SDDM_CONF_DIR"
  printf '[Autologin]\nUser=colby\nSession=plasma.desktop\nRelogin=true\n' > "$CONF"
  printf 'anna:x:1000:1000::/home/anna:/bin/bash\n' > "$ATRIUM_PASSWD"
  run "$INIT"
  [ "$status" -eq 0 ]
  grep -qx 'User=colby' "$CONF"
  grep -qx 'Session=atrium-gaming.desktop' "$CONF"
}

@test "invalid user in existing config falls back to passwd scan" {
  mkdir -p "$ATRIUM_SDDM_CONF_DIR"
  printf '[Autologin]\nUser=\nSession=plasma.desktop\n' > "$CONF"
  printf 'anna:x:1000:1000::/home/anna:/bin/bash\n' > "$ATRIUM_PASSWD"
  run "$INIT"
  grep -qx 'User=anna' "$CONF"
  grep -qx 'Session=atrium-gaming.desktop' "$CONF"
}

@test "first boot writes Plasma Login Manager autologin into gaming" {
  printf 'anna:x:1000:1000::/home/anna:/bin/bash\n' > "$ATRIUM_PASSWD"
  run "$INIT"
  [ "$status" -eq 0 ]
  grep -qx 'User=anna' "$PLM_CONF"
  grep -qx 'Session=atrium-gaming.desktop' "$PLM_CONF"
}

@test "keeps the user from an existing Plasma Login Manager config" {
  mkdir -p "$ATRIUM_PLM_CONF_DIR"
  printf '[Autologin]\nUser=colby\nSession=plasma.desktop\nRelogin=true\n' > "$PLM_CONF"
  printf 'anna:x:1000:1000::/home/anna:/bin/bash\n' > "$ATRIUM_PASSWD"
  run "$INIT"
  [ "$status" -eq 0 ]
  grep -qx 'User=colby' "$PLM_CONF"
  grep -qx 'Session=atrium-gaming.desktop' "$PLM_CONF"
}
