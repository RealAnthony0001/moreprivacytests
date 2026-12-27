#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node desktop-install ardia brave chromium firefox helium ladybird safari
