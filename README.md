# AtriumOS

AtriumOS is a gaming-focused Linux OS with a unified game library. It installs from a USB stick, boots straight into a controller-friendly game launcher, and keeps a full desktop one menu away.

> Status: early development (Phase 1, base system). Not ready for everyday use.

## What it is

- Built on Fedora Atomic: the system is a single read-only image, updates apply on reboot, and the previous version stays available at boot if an update goes wrong.
- Boots into Gaming Mode, a full-screen launcher. Desktop Mode (KDE Plasma) is one menu item away, and a desktop icon brings you back.
- Two editions: **standard** (handhelds and AMD/Intel graphics) and **NVIDIA** (beta; open NVIDIA driver, RTX 20-series and newer).

## Building

Requires Podman and [just](https://github.com/casey/just).

```bash
just build          # standard image -> localhost/atriumos:test
just smoke          # check the built image
just build-nvidia   # NVIDIA image (set NVIDIA_BASE to override the base tag)
just test           # checks that run without a container runtime
```

GitHub Actions builds and publishes `ghcr.io/macattack1/atriumos` and `ghcr.io/macattack1/atriumos-nvidia`.

## License

GPL-3.0. See [LICENSE](LICENSE).
