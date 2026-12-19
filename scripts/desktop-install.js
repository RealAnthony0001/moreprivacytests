const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const path = require('path');
const minimist = require('minimist');
const { execSync, parseBrowserKey } = require('./utils');
const { macOSdefaultBrowserSettings, defaultAppDirectory } = require('./desktop-constants');

const downloadFile = (url, destPath) => {
  if (new URL(url).protocol !== 'https:') throw new Error('Expected an HTTPS installer URL');
  require('node:child_process').execFileSync('curl', [
    '-L', '-f', '--http1.1', '--retry', '5', '--retry-all-errors', '--retry-delay', '2',
    '-C', '-', '-o', destPath, '--', url
  ]);
};

// e.g. Safari Technology Preview links on https://developer.apple.com/safari/resources/
// — pick the DMG whose label matches the host's macOS major version.
const resolvePageReleaseDmgUrl = ({ url }) => {
  const html = execSync(`curl -sL -A "Mozilla/5.0" "${url}"`, { encoding: 'utf8' });
  const major = execSync('sw_vers -productVersion', { encoding: 'utf8' }).trim().split('.')[0];
  const blocks = [...html.matchAll(/<li class="dmg">([\s\S]*?)<\/li>/g)];
  for (const [, block] of blocks) {
    const text = block.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
    const href = block.match(/href="(https:\/\/[^"]+\.dmg)"/)?.[1];
    if (href && new RegExp(`macOS\\s*${major}\\b`).test(text)) {
      return href;
    }
  }
  throw new Error(`No DMG for macOS ${major} at ${url}`);
};

const getDmgUrl = ({ nightlyPageRelease, nightlyDmgUrl }) =>
  nightlyPageRelease ? resolvePageReleaseDmgUrl(nightlyPageRelease) : nightlyDmgUrl;
const verifyInstaller = (installerPath, expectedKind) => {
  const { size } = fs.statSync(installerPath);
  if (size < 1024 * 1024) {
    throw new Error(`Downloaded file is too small to be a ${expectedKind} (${size} bytes)`);
  }
  const fileType = execSync(`file -b "${installerPath}"`, { encoding: 'utf8' }).trim();
  if (/HTML|ASCII text|XML|JSON/i.test(fileType)) {
    throw new Error(`Downloaded file is not a ${expectedKind} (${fileType})`);
  }
};

const findAppBundle = (mountPoint, preferredAppName) => {
  const preferred = path.join(mountPoint, `${preferredAppName}.app`);
  if (fs.existsSync(preferred)) {
    return preferred;
  }
  const apps = fs.readdirSync(mountPoint).filter((entry) => entry.endsWith('.app'));
  if (apps.length === 1) {
    return path.join(mountPoint, apps[0]);
  }
  if (apps.length === 0) {
    throw new Error(`Could not find app bundle in ${mountPoint}`);
  }
  throw new Error(
    `Could not find "${preferredAppName}.app" in ${mountPoint} (found: ${apps.join(', ')})`);
};

const findPkgInMount = (mountPoint) => {
  const pkgs = fs.readdirSync(mountPoint).filter((entry) => entry.endsWith('.pkg'));
  if (pkgs.length === 1) {
    return path.join(mountPoint, pkgs[0]);
  }
  if (pkgs.length > 1) {
    throw new Error(`Multiple PKGs in ${mountPoint}: ${pkgs.join(', ')}`);
  }
  return null;
};

const installFromDmg = async (browserKey, installSettings) => {
  const dmgPath = path.join(os.tmpdir(), `${browserKey}.dmg`);
  const mountPoint = path.join(os.tmpdir(), `${browserKey}_mount`);
  let mounted = false;

  await fsPromises.mkdir(mountPoint, { recursive: true });

  try {
    const dmgUrl = getDmgUrl(installSettings);
    if (!dmgUrl) {
      throw new Error(`No DMG URL configured for "${browserKey}"`);
    }
    console.log(`Downloading ${browserKey} from ${dmgUrl}`);
    downloadFile(dmgUrl, dmgPath);
    verifyInstaller(dmgPath, 'DMG');

    execSync(`hdiutil attach "${dmgPath}" -nobrowse -mountpoint "${mountPoint}"`);
    mounted = true;

    const destApp = path.join(defaultAppDirectory, `${installSettings.appName}.app`);
    // STP (and similar) ship a PKG inside the DMG rather than a drag-install .app.
    const pkgPath = findPkgInMount(mountPoint);
    if (pkgPath) {
      if (fs.existsSync(destApp)) {
        execSync(`sudo rm -rf "${destApp}"`);
      }
      execSync(`sudo installer -pkg "${pkgPath}" -target /`);
      if (!fs.existsSync(destApp)) {
        throw new Error(`PKG install did not create ${destApp}`);
      }
      console.log(`Installed ${path.basename(destApp)} to ${defaultAppDirectory}`);
      return;
    }

    const appBundle = findAppBundle(mountPoint, installSettings.appName);
    if (fs.existsSync(destApp)) {
      execSync(`rm -rf "${destApp}"`);
    }
    execSync(`cp -R "${appBundle}" "${destApp}"`);
    console.log(`Installed ${path.basename(destApp)} to ${defaultAppDirectory}`);
  } finally {
    if (mounted) {
      execSync(`hdiutil detach "${mountPoint}" -quiet`);
    }
    await fsPromises.unlink(dmgPath).catch(() => {});
  }
};

const installBrowser = async browserKey => {
  const { browser } = parseBrowserKey(browserKey);
  const settings = macOSdefaultBrowserSettings[browser];
  if (browser === 'helium' && !settings.nightlyDmgUrl) {
    const bundle = path.join(defaultAppDirectory, settings.name + '.app');
    if (fs.existsSync(bundle)) return;
    throw new Error(`Supply a nightly build at ${bundle} or set HELIUM_NIGHTLY_DMG_URL`);
  }
  await installFromDmg(browserKey, { ...settings, appName: settings.name });
};

const removeBrowser = (browserKey) => {
  const { browser } = parseBrowserKey(browserKey);
  const appPath = path.join(defaultAppDirectory, macOSdefaultBrowserSettings[browser].name + '.app');
  if (!fs.existsSync(appPath)) {
    throw new Error(`Browser "${browserKey}" is not installed at ${appPath}`);
  }
  fs.rmSync(appPath, { recursive: true });
  console.log(`Removed ${path.basename(appPath)} from ${defaultAppDirectory}`);
};

const main = async () => {
  const { _, remove } = minimist(process.argv.slice(2), { boolean: ['remove'] });
  const browserKeys = _;
  if (browserKeys.length === 0) {
    console.error('Usage: node desktop-install [--remove] <browser> [browser...]');
    console.error('Examples: node desktop-install firefox  |  node desktop-install firefox-nightly');
    process.exit(1);
  }
  for (const browserKey of browserKeys) {
    if (remove) {
      removeBrowser(browserKey);
    } else {
      await installBrowser(browserKey);
    }
  }
};

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
