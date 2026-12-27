#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node desktop-install ardia blood brave chromium firefox helium ladybird safari
