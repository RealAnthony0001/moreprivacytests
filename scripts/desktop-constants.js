const macOSdefaultBrowserSettings = {
  ardia: {
    name: 'Ardia Nightly',
    binaryName: 'ardia',
    basedOn: 'ardia',
    useOpen: true,
    postLaunchDelay: 5000,
    nightlyDmgUrl: process.arch === 'arm64' ? 'https://ardia.dev/nightly' : 'https://ardia.dev/nightly-intel'
  },
  brave: {
    name: 'Brave Browser Nightly',
    usePkill: true,
    basedOn: 'chromium',
    nightlyDmgUrl: 'https://laptop-updates.brave.com/latest/osx/nightly'
  },
  firefox: {
    name: 'Firefox Nightly',
    binaryName: 'firefox',
    basedOn: 'firefox',
    env: { MOZ_DISABLE_AUTO_SAFE_MODE: '1', MOZ_CRASHREPORTER_DISABLE: '1' },
    nightlyDmgUrl: 'https://download.mozilla.org/?product=firefox-nightly-latest-ssl&os=osx&lang=en-US',
    postLaunchDelay: 5000
  },
  helium: {
    name: 'Helium Nightly',
    binaryName: 'Helium',
    basedOn: 'chromium',
    nightlyDmgUrl: process.env.HELIUM_NIGHTLY_DMG_URL
  },
  safari: {
    name: 'Safari Technology Preview',
    useOpen: true,
    basedOn: 'safari',
    nightlyPageRelease: { url: 'https://developer.apple.com/safari/resources/' }
  }
};

const defaultAppDirectory = '/Applications';

module.exports = { macOSdefaultBrowserSettings, defaultAppDirectory };
