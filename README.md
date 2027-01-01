# More Privacy Tests

This fork of [PrivacyTests](https://github.com/privacytests/privacytests) compares Ardia, Brave, Chromium, Firefox, Helium, Ladybird and Safari in standard macOS windows. Each browser uses the first available channel in this order — nightly, dev, beta, release. See the [runner instructions](scripts/README.md).

## ⚠️ WARNING ⚠️ ##

Please contact the author before publishing results from PrivacyTests. The test suite is finicky and needs care to be run correctly and give accurate results.

## The Project ##

PrivacyTests is an open-source testing program that measures browser privacy characteristics, and a website, https://privacytests.org, that renders the results for human consumption.

PrivacyTests uses the MIT license.

* aioquic: a submodule with a fork of the aioquic project for HTTP3-related tests
* assets: copy, css, icons, images, fonts for running tests and rendering pages
* live: express JS files for the test server
* results: raw results are saved in this directory
* scripts: scripts for running tests and rendering website and results pages
* static: static files for the test server

The published site lives in a separate repository, [privacytests-website](https://github.com/privacytests/privacytests-website). To prepare or publish results, clone it as a **sibling** of this repo:

```
parent/
  privacytests/          # this repository (tests)
  privacytests-website/      # published HTML/JSON/PNG (optional for running tests)
```

Or set `WEBSITE_DIR` to that checkout. Running tests only requires this repository.

## Automated comparisons

[GitHub Actions](https://github.com/RealAnthony0001/moreprivacytests/actions/workflows/desktop-tests.yml) runs the desktop suite on pushes to main, daily at midnight UTC and on manual dispatch. A Linux job first compares the latest published version of each browser with the newest completed, non-cancelled main run that has a report. Trials from the same runner image and channel are reused while that version is current, so only new versions and missing trials request a macOS runner. Trials saved before the tests last changed are run again; raise `testRevision` in `scripts/desktop-constants.js` with any change that can affect results. If a version cannot be determined, the browser gets a runner, and the job skips testing when the installed version matches both saved trials. Firefox Nightly keeps one version number for about a month, so its daily builds are not retested. Select **Test even unchanged browser versions** on manual dispatch to refresh all results.

The HTTP/3 preflight checks run on Ubuntu 24.04. Each newly tested browser runs twice on independent Apple Silicon (ARM64) runners using macOS 27 (GitHub’s `xcode-27` label). The two trials support fingerprint consistency checks. It groups completed trials by browser and channel, then deploys [the report](https://realanthony0001.github.io/moreprivacytests/) and [raw JSON](https://realanthony0001.github.io/moreprivacytests/desktop.json) to GitHub Pages.

If the only failures are desktop trials that never received a hosted runner, and any report step that lacked their results, GitHub Actions retries the failed jobs up to twice. A newer main run supersedes pending retries.

All seven browsers stay visible. For each browser with no completed trial, publishing searches earlier main reports newest first, including reports from partially failed runs. The Tested row shows each browser's test date. Saved results of browsers that are no longer compared are ignored. If any browser has no usable history, deployment stops and the existing site stays online. A tracker counts as blocked only if its link still works from the runner. Otherwise that test shows as failed to run. An IP address counts as hidden only if the browser's address is outside the runner's /24 network, because hosted runners use neighboring addresses. The language and accent color tests and some tracking parameter tests use pages served from the runner, because upstream hosts the other test pages.

Extension comparisons and individual browser runs are manual and do not deploy.

The header that stays on screen shows each browser's name, channel, and passed and failed counts. The rows below it show the version, the browser it is based on and that browser's version (such as Chromium for Ardia, Brave and Helium), and the release and test dates in UTC. An ≈ marks an estimate from the downloaded installer's Last-Modified header when the publisher provides no release date. Publishing checks version-specific GitHub releases for Ardia, Brave, Helium and Ladybird when publisher metadata is missing, including for recovered results. If a date is still unavailable, the existing site stays online.
