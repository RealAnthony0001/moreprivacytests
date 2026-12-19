#!/bin/sh
set -eu
cd "$(dirname "$0")"
node desktop-install ardia-nightly brave-nightly firefox-nightly safari-nightly
if [ -n "${HELIUM_NIGHTLY_DMG_URL:-}" ]; then
  node desktop-install helium-nightly
fi
