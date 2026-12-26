#!/bin/sh
# Use the source desktop run, even when republishing an older report.
set -eu
case "$1" in ''|*[!0-9]*) exit 1 ;; esac
runs=$(gh run list --repo "$GITHUB_REPOSITORY" --workflow desktop-tests.yml \
  --branch main --limit 100 --json databaseId,status,conclusion \
  --jq "[.[] | select(.databaseId < $1 and .status == \"completed\" and .conclusion != \"cancelled\")][:20][].databaseId")
# Runs that failed early have no report, so continue to the newest one that does.
for previous in $runs; do
  dir="$RUNNER_TEMP/previous-$previous"
  if gh run download "$previous" --repo "$GITHUB_REPOSITORY" --name rendered-pages --dir "$dir" &&
      [ -s "$dir/desktop.json" ]; then
    echo "PREVIOUS_REPORT=$dir/desktop.json" >> "$GITHUB_ENV"
    echo "PREVIOUS_RUN=$previous" >> "$GITHUB_ENV"
    exit 0
  fi
done
echo "::notice::Previous desktop report unavailable. Omitting changes."
