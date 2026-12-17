#!/usr/bin/env bats
# The launcher sets InputPlumber's device management, intercept mode and volume profile.
# InputPlumber's own polkit policy requires an admin password for those, and Gaming Mode
# has no password prompt, so AtriumOS allows them for the active local session only.

RULE="$BATS_TEST_DIRNAME/../system_files/usr/share/polkit-1/rules.d/50-atriumos-inputplumber.rules"

# Prints the rule's answer for an action and a subject (local, active).
decide() {
  node -e '
    const fs = require("fs");
    let rule;
    const polkit = { Result: { YES: "yes", NO: "no" }, addRule: (f) => { rule = f; } };
    new Function("polkit", fs.readFileSync(process.argv[1], "utf8"))(polkit);
    const out = rule({ id: process.argv[2] }, { local: process.argv[3] === "1", active: process.argv[4] === "1" });
    console.log(out === undefined ? "pass" : out);
  ' "$RULE" "$1" "$2" "$3"
}

@test "active local session may make the calls the launcher needs" {
  for id in org.shadowblip.InputPlumber.SetManageAllDevices \
            org.shadowblip.Input.CompositeDevice.SetInterceptMode \
            org.shadowblip.Input.CompositeDevice.SetInterceptActivation \
            org.shadowblip.Input.CompositeDevice.LoadProfileFromYaml; do
    [ "$(decide "$id" 1 1)" = yes ]
  done
}

@test "remote or inactive sessions get no extra rights" {
  [ "$(decide org.shadowblip.Input.CompositeDevice.SetInterceptMode 0 1)" = pass ]
  [ "$(decide org.shadowblip.Input.CompositeDevice.SetInterceptMode 1 0)" = pass ]
}

@test "other InputPlumber actions keep their default policy" {
  [ "$(decide org.shadowblip.Input.CompositeDevice.SetTargetDevices 1 1)" = pass ]
  [ "$(decide org.shadowblip.InputPlumber.CreateCompositeDevice 1 1)" = pass ]
}
