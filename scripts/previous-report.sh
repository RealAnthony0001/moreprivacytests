#!/bin/sh
# Use the source desktop run, even when republishing an older report.
set -eu
case "$1" in ''|*[!0-9]*) exit 1 ;; esac
previous=$(gh run list --repo "$GITHUB_REPOSITORY" --workflow desktop-tests.yml \
  --branch main --limit 100 --json databaseId,status,conclusion \
  --jq "first(.[] | select(.databaseId < $1 and .status == \"completed\" and .conclusion != \"cancelled\")) | .databaseId // empty")
if [ -n "$previous" ] && gh run download "$previous" --repo "$GITHUB_REPOSITORY" \
    --name rendered-pages --dir "$RUNNER_TEMP/previous" && [ -s "$RUNNER_TEMP/previous/desktop.json" ]; then
  echo "PREVIOUS_REPORT=$RUNNER_TEMP/previous/desktop.json" >> "$GITHUB_ENV"
  echo "PREVIOUS_RUN=$previous" >> "$GITHUB_ENV"
else
  echo "::notice::Previous desktop report unavailable. Omitting changes."
fi
