#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node desktop-install ardia brave firefox helium ladybird safari
