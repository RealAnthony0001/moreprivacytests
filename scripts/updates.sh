#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node desktop-install ardia-nightly brave-nightly firefox-nightly safari-nightly
