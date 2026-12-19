#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node desktop-install brave-nightly firefox-nightly safari-nightly
