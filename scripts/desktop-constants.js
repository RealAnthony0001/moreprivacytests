const fs = require('node:fs');
const path = require('node:path');

const defaultAppDirectory = '/Applications';
const channels = ['nightly', 'dev', 'beta', 'release'];
const firefox = product => `https://download.mozilla.org/?product=${product}-latest-ssl&os=osx&lang=en-US`;
const brave = channel => `https://laptop-updates.brave.com/latest/osx/${channel}`;

// `basedOn` selects how a browser is launched. `base` names the separate
// browser it is built from, which the report shows with its version.
const macOSdefaultBrowserSettings = {
  ardia: {
    binaryName: 'ardia',
    basedOn: 'ardia',
    base: 'Chromium',
    useOpen: true,
    postLaunchDelay: 5000,
    builds: {
      nightly: {
        name: 'Ardia Nightly',
        url: 'https://ardia.dev/nightly',
        // The rolling release names its current version only in its notes.
        latest: { url: 'https://api.github.com/repos/ardia-browser/ardia/releases/tags/nightly', pattern: /\bNow (\d[\w.-]*?)[:.]? / }
      },
      release: { name: 'Ardia', repo: 'ardia-browser/ardia' }
    }
  },
  brave: {
    usePkill: true,
    basedOn: 'chromium',
    base: 'Chromium',
    builds: {
      nightly: {
        name: 'Brave Browser Nightly',
        url: brave('nightly'),
        latest: { url: 'https://versions.brave.com/latest/nightly-macos-arm64.version', pattern: /^(\d+\.\d+\.\d+)\s*$/ }
      },
      dev: { name: 'Brave Browser Dev', url: brave('dev') },
      beta: { name: 'Brave Browser Beta', url: brave('beta') },
      release: { name: 'Brave Browser', url: brave('release') }
    }
  },
  chromium: {
    binaryName: 'Chromium',
    basedOn: 'chromium',
    builds: {
      nightly: { name: 'Chromium', snapshots: 'https://commondatastorage.googleapis.com/chromium-browser-snapshots/Mac_Arm' }
    }
  },
  firefox: {
    binaryName: 'firefox',
    basedOn: 'firefox',
    env: { MOZ_DISABLE_AUTO_SAFE_MODE: '1', MOZ_CRASHREPORTER_DISABLE: '1' },
    postLaunchDelay: 5000,
    builds: {
      nightly: {
        name: 'Firefox Nightly',
        url: firefox('firefox-nightly'),
        latest: { url: 'https://product-details.mozilla.org/1.0/firefox_versions.json', pattern: /"FIREFOX_NIGHTLY":\s*"([^"]+)"/ }
      },
      dev: { name: 'Firefox Developer Edition', url: firefox('firefox-devedition') },
      beta: { name: 'Firefox Beta', url: firefox('firefox-beta') },
      release: { name: 'Firefox', url: firefox('firefox') }
    }
  },
  helium: {
    binaryName: 'Helium',
    basedOn: 'chromium',
    base: 'Chromium',
    builds: {
      nightly: { name: 'Helium Nightly', url: process.env.HELIUM_NIGHTLY_DMG_URL },
      dev: { name: 'Helium Dev', url: process.env.HELIUM_DEV_DMG_URL },
      beta: { name: 'Helium Beta', repo: 'imputnet/helium-macos', installedName: 'Helium' },
      release: { name: 'Helium Release', url: process.env.HELIUM_RELEASE_DMG_URL }
    }
  },
  ladybird: {
    basedOn: 'ladybird',
    useOpen: true,
    postLaunchDelay: 5000,
    builds: {
      nightly: { name: 'Ladybird Nightly' },
      dev: { name: 'Ladybird Dev' },
      beta: { name: 'Ladybird Beta' },
      release: { name: 'Ladybird', manifest: 'https://download.ladybird.org/releases.json', label: 'Alpha' }
    }
  },
  safari: {
    useOpen: true,
    basedOn: 'safari',
    builds: {
      dev: {
        name: 'Safari Technology Preview',
        page: 'https://developer.apple.com/safari/resources/',
        latest: { url: 'https://developer.apple.com/safari/resources/', pattern: />Release<\/p>\s*<p[^>]*>\s*(\d+)\s*</ }
      },
      release: { name: 'Safari', system: true }
    }
  }
};

const buildsFor = browser => {
  const { builds } = macOSdefaultBrowserSettings[browser];
  return channels.filter(channel => builds[channel]).map(channel => ({ channel, ...builds[channel] }));
};

// Increase this whenever a change to the tests can change their results, so
// that trials saved before it are measured again.
const testRevision = 5;

// Saved trials can stand in for a new run only if they ran the current tests.
// A null base version was looked for but not found.
const isCurrentTrial = ({ browser, baseVersion, testRevision: revision }) => revision === testRevision &&
  (!macOSdefaultBrowserSettings[browser].base || baseVersion !== undefined);

const installedBuild = (browser, appDir = defaultAppDirectory) => {
  for (const build of buildsFor(browser)) {
    const directories = browser === 'safari' ? [appDir] : [path.join(appDir, 'PrivacyTests'), appDir];
    for (const directory of directories) {
      for (const name of [build.name, build.installedName].filter(Boolean)) {
        if (fs.existsSync(path.join(directory, name + '.app', 'Contents', 'Info.plist'))) {
          return { ...build, name, directory };
        }
      }
    }
  }
  throw new Error(`No supported ${browser} build in ${appDir}. Run node desktop-install ${browser}`);
};

module.exports = { macOSdefaultBrowserSettings, defaultAppDirectory, buildsFor, testRevision, isCurrentTrial, installedBuild };
