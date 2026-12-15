image := "localhost/atriumos:test"
image_nvidia := "localhost/atriumos-nvidia:test"
nvidia_base := env_var_or_default("NVIDIA_BASE", "ghcr.io/ublue-os/kinoite-nvidia-open:latest")

build:
    podman build -t {{image}} .

build-nvidia:
    podman build --build-arg BASE_IMAGE={{nvidia_base}} --build-arg VARIANT=nvidia -t {{image_nvidia}} .

smoke:
    tests/smoke.sh {{image}}

smoke-nvidia:
    tests/smoke.sh {{image_nvidia}}

# Checks that run without a container runtime.
test:
    tests/run-local.sh
