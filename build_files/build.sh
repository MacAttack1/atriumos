#!/usr/bin/env bash
# Runs once inside the image build. Package installs and service setup go here.
set -euxo pipefail

echo "Building AtriumOS (${VARIANT:-standard})"
