# Desktop tests

GitHub Actions runs browser trials on macOS 27. Local runs allow other macOS versions. Both require Apple Silicon (ARM64). Use a dedicated macOS test account. The suite quits browsers and changes system proxy, DNS, screen and browser settings. Safari Technology Preview uses the account's own profile.

From this directory, use Node 24 and run

```sh
PUPPETEER_SKIP_DOWNLOAD=true npm ci
brew install mkcert
mkcert -install
sh updates.sh
```

Run `sh updates.sh` before testing to fetch the latest available build of each browser. The installer and runner prefer nightly, then dev, beta and release. A local build can satisfy a channel if its download fails. The runner itself uses installed apps only. Downloaded copies go in `/Applications/PrivacyTests`; Apple installs Safari Technology Preview in `/Applications`.

- Ardia defaults to Nightly and falls back to release.
- [Blood Browser](https://bloodbrowser.context.dev/) is headless and publishes a bare Apple Silicon executable. The installer verifies its SHA-256 checksum and wraps it in an app bundle. The runner opens pages over DevTools in one shared browser with a persistent profile. It passes the tracking cookie proxy as a flag because Blood Browser ignores the macOS proxy settings. Version 0.1.1 can leave the page after some tracker scripts empty, so the runner loads a page again if it stays empty for about 10 seconds. Its screen size, time zone and preferences may come from fixed headless defaults.
- Brave and Firefox try all four channels. Firefox Developer Edition counts as dev.
- [Chromium](https://www.chromium.org/getting-involved/download-chromium/) uses the newest Apple Silicon snapshot of its main branch and counts as nightly. The project publishes several snapshots a day, and their version changes about daily. They are not signed by a developer, so after an update macOS may ask to let Chromium use its saved keychain entry.
- [Helium](https://helium.computer/) currently distributes its public build as beta. Its latest macOS DMG is selected by CPU architecture. Optional trusted HTTPS overrides are `HELIUM_NIGHTLY_DMG_URL`, `HELIUM_DEV_DMG_URL` and `HELIUM_RELEASE_DMG_URL`. A local Helium Nightly.app or Helium Dev.app also takes priority.
- [Ladybird](https://ladybird.org/download/) publishes an Apple Silicon macOS alpha. The installer uses the latest compatible public release and verifies its SHA-256 checksum. Locally installed Nightly, Dev or Beta bundles take priority. Ladybird uses the test account’s profile.
- Safari Technology Preview counts as dev. If unavailable, the runner uses the system Safari version. Both use the test account's own profile.

Start `sudo node monitor-dns.js` in another terminal for the DNS tests. Use `--skip=dns` to omit them. Set `CI=true` to skip opening reports and generating screenshots with Puppeteer.

```sh
mkdir -p ../results
CI=true node test --browser=firefox --out=../results/firefox-1.json
CI=true node run-batch --repeats=1
CI=true node run-batch --browsers=brave,safari --repeats=3
```

The default batch runs five trials per browser and writes desktop.json and desktop.html under ../artifacts/desktop. Each trial records its channel and version, plus the Chromium version that Ardia, Brave and Helium are built from. Use `--app-dir` to select a different applications folder or `--categories=main,https` to select tests.

To combine separate trial files named like firefox-1.json, run `CI=true node render-multiple --dir=../artifacts --out-dir=..`. Keep the original JSON files for reproducibility.
