# Nightly desktop tests

Use a dedicated macOS test account. The suite quits browsers and changes system proxy, DNS, screen and browser settings. Safari Technology Preview uses the account's own profile.

From this directory, use Node 24 and run

```sh
PUPPETEER_SKIP_DOWNLOAD=true npm ci
brew install mkcert
mkcert -install
sh updates.sh
```

The installer downloads [Ardia Nightly](https://ardia.dev/nightly) for the host architecture and copies the bundle to `Ardia Nightly.app` so it can coexist with `Ardia.app`. Ardia uses its own test profile via `ARDIA_DATA_DIR`.

Supply a trusted nightly build as `/Applications/Helium Nightly.app` or set `HELIUM_NIGHTLY_DMG_URL` to an HTTPS DMG URL before running `sh updates.sh`. The build source is your responsibility. The installer cannot verify the channel of a custom build. Scheduled CI includes Helium when the same repository variable is set. Use a universal DMG for both architectures. Without Helium, select `--browsers=ardia,brave,firefox,safari` locally.

Start `sudo node monitor-dns.js` in another terminal for the DNS tests. Use `--skip=dns` to omit them. Set `CI=true` to skip opening reports and generating screenshots with Puppeteer.

```sh
mkdir -p ../results
CI=true node test --browser=firefox-nightly --out=../results/firefox-nightly-1.json
CI=true node run-batch --repeats=1
CI=true node run-batch --browsers=brave-nightly,safari-nightly --repeats=3
```

The default batch runs five trials per browser and writes nightly.json and nightly.html under ../artifacts/nightly. Bare browser names also select nightly builds. Safari uses Technology Preview, following upstream. Use `--app-dir` to select a different applications folder or `--categories=main,https` to select tests.

To combine separate trial files named like firefox-nightly-1.json, run `CI=true node render-multiple --dir=../artifacts --out-dir=..`. Keep the original JSON files for reproducibility.
