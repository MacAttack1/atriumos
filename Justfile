image := "localhost/atriumos:test"
image_nvidia := "localhost/atriumos-nvidia:test"

build:
    podman build -t {{image}} .

build-nvidia: build
    #!/usr/bin/env bash
    set -euo pipefail
    fedora=$(podman run --rm {{image}} rpm -E %fedora)
    podman pull -q "ghcr.io/ublue-os/akmods:main-$fedora" >/dev/null
    kernel=$(podman image inspect --format '{{"{{"}} index .Labels "ostree.linux" {{"}}"}}' "ghcr.io/ublue-os/akmods:main-$fedora")
    podman build -f Containerfile.nvidia --build-arg BASE={{image}} \
      --build-arg AKMODS_TAG="main-$fedora-$kernel" -t {{image_nvidia}} .

smoke:
    tests/smoke.sh {{image}}

smoke-nvidia:
    tests/smoke.sh {{image_nvidia}}

# Checks that run without a container runtime.
test:
    tests/run-local.sh
