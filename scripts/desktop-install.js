const { buildDate, saveBuildDate } = require('./build-date');
const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const path = require('path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const minimist = require('minimist');
const { execFileSync } = require('node:child_process');
const { execSync, parseBrowserKey, assertSupportedHost } = require('./utils');
const { macOSdefaultBrowserSettings, buildsFor, installedBuild, defaultAppDirectory } = require('./desktop-constants');

const downloadFile = (url, destPath) => {
  if (new URL(url).protocol !== 'https:') throw new Error('Expected an HTTPS installer URL');
  return execFileSync('curl', [
    '--dump-header', '-',
    '-L', '-f', '--http1.1', '--retry', '5', '--retry-all-errors', '--retry-delay', '2',
    '-C', '-', '-o', destPath, '--', url
  ], { encoding: 'utf8' });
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

// Apple Silicon (arm64) downloads only.
const releaseAsset = (browser, release) => {
  const suffix = {
    ardia: `Ardia-${release.tag_name.replace(/^v/, '')}.dmg`,
    blood: 'blood-browser-macos-arm64.gz',
    helium: '_arm64-macos.dmg'
  }[browser];
  const asset = release.assets.find(item => item.name.endsWith(suffix));
  if (!asset) throw new Error(`No arm64 download in ${release.tag_name}`);
  return asset;
};

const ladybirdDownload = (manifest) => {
  const asset = [...manifest.releases]
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
    .flatMap(release => release.downloads.map(file => ({ ...file, published: release.published, version: release.version })))
    .find(file => file.platform === 'macOS' && file.architecture === 'arm64' && file.name.endsWith('.dmg'));
  if (!asset) throw new Error('No Ladybird DMG for macOS arm64');
  return asset;
};

// The project's own builds of its main branch, numbered by commit position.
const snapshotUrl = (snapshots, revision, file) => {
  if (!/^\d+$/.test(revision.trim())) throw new Error(`Unexpected snapshot revision: ${revision}`);
  return `${snapshots}/${revision.trim()}/${file}`;
};

const getDownload = (browser, build) => {
  if (build.snapshots) {
    const revision = execFileSync('curl', ['-fsSL', `${build.snapshots}/LAST_CHANGE`], { encoding: 'utf8' });
    return { url: snapshotUrl(build.snapshots, revision, 'chrome-mac.zip') };
  }
  if (build.page) return { url: resolvePageReleaseDmgUrl({ url: build.page }) };
  if (!build.repo) return { url: build.url };
  const token = process.env.GITHUB_TOKEN;
  const url = `https://api.github.com/repos/${build.repo}/releases/latest`;
  // Keep credentials out of command arguments and curl error messages.
  const data = execFileSync('curl', ['-fsSL', '--header', '@-', url], {
    encoding: 'utf8',
    input: token ? `Authorization: Bearer ${token}\n` : ''
  });
  const release = JSON.parse(data);
  const asset = releaseAsset(browser, release);
  return {
    url: asset.browser_download_url,
    published: release.published_at,
    sha256: asset.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1]
  };
};

const verifyChecksum = async (file, expected) => {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (!expected || hash.digest('hex') !== expected) {
    throw new Error(`Checksum mismatch for ${path.basename(file)}`);
  }
};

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

// Replace an installed app only once its new copy is complete.
const replaceApp = async (appBundle, directory, name) => {
  const destApp = path.join(directory, `${name}.app`);
  const staged = await fsPromises.mkdtemp(path.join(directory, '.install-'));
  try {
    const copy = path.join(staged, `${name}.app`);
    execFileSync('cp', ['-R', appBundle, copy]);
    await fsPromises.access(path.join(copy, 'Contents', 'Info.plist'));
    await fsPromises.rm(destApp, { recursive: true, force: true });
    await fsPromises.rename(copy, destApp);
  } finally {
    await fsPromises.rm(staged, { recursive: true, force: true });
  }
  return destApp;
};

const installFromZip = async (browserKey, build, directory = path.join(defaultAppDirectory, 'PrivacyTests')) => {
  const { url, published } = getDownload(browserKey, build);
  const temporary = await fsPromises.mkdtemp(path.join(os.tmpdir(), `${browserKey}-`));
  try {
    const archive = path.join(temporary, 'download.zip');
    console.log(`Downloading ${browserKey} from ${url}`);
    const date = buildDate(published, downloadFile(url, archive));
    verifyInstaller(archive, 'ZIP');
    const extracted = path.join(temporary, 'extracted');
    execFileSync('ditto', ['-x', '-k', archive, extracted]);
    // Snapshots keep the app in a folder named after the archive.
    const appBundle = findAppBundle(path.join(extracted, path.basename(url, '.zip')), build.name);
    await fsPromises.mkdir(directory, { recursive: true });
    saveBuildDate(await replaceApp(appBundle, directory, build.name), date);
    console.log(`Installed ${build.name}.app to ${directory}`);
  } finally {
    await fsPromises.rm(temporary, { recursive: true, force: true });
  }
};

const installFromDmg = async (browserKey, build) => {
  const dmgPath = path.join(os.tmpdir(), `${browserKey}-${build.channel}.dmg`);
  const mountPoint = path.join(os.tmpdir(), `${browserKey}_mount`);
  let mounted = false;

  await fsPromises.mkdir(mountPoint, { recursive: true });

  try {
    const asset = build.manifest
      ? ladybirdDownload(JSON.parse(execFileSync('curl', ['-fsSL', build.manifest], { encoding: 'utf8' })))
      : null;
    const { url: dmgUrl, published } = asset ?? getDownload(browserKey, build);
    if (!dmgUrl) {
      throw new Error(`No DMG URL configured for "${browserKey}"`);
    }
    console.log(`Downloading ${browserKey} from ${dmgUrl}`);
    const date = buildDate(published, downloadFile(dmgUrl, dmgPath));
    verifyInstaller(dmgPath, 'DMG');
    if (asset) await verifyChecksum(dmgPath, asset.sha256);

    execSync(`hdiutil attach "${dmgPath}" -nobrowse -mountpoint "${mountPoint}"`);
    mounted = true;

    const directory = build.page ? defaultAppDirectory : path.join(defaultAppDirectory, 'PrivacyTests');
    await fsPromises.mkdir(directory, { recursive: true });
    const destApp = path.join(directory, `${build.name}.app`);
    // STP (and similar) ship a PKG inside the DMG rather than a drag-install .app.
    const pkgPath = findPkgInMount(mountPoint);
    if (pkgPath) {
      if (!build.page) throw new Error('Unexpected package installer');
      execSync(`sudo installer -pkg "${pkgPath}" -target /`);
      if (!fs.existsSync(destApp)) {
        throw new Error(`PKG install did not create ${destApp}`);
      }
      saveBuildDate(destApp, date);
      console.log(`Installed ${path.basename(destApp)} to ${directory}`);
      return;
    }

    const appBundle = findAppBundle(mountPoint, build.name);
    await replaceApp(appBundle, directory, build.name);
    saveBuildDate(destApp, date);
    console.log(`Installed ${path.basename(destApp)} to ${directory}`);
  } finally {
    if (mounted) {
      execSync(`hdiutil detach "${mountPoint}" -quiet`);
    }
    await fsPromises.unlink(dmgPath).catch(() => {});
  }
};

// Wrap a bare executable in an app bundle, so that finding, versioning and
// stopping it work as for the other browsers.
const bundleBinary = async (binary, app, binaryName) => {
  const contents = path.join(app, 'Contents');
  const executable = path.join(contents, 'MacOS', binaryName);
  await fsPromises.mkdir(path.dirname(executable), { recursive: true });
  await fsPromises.writeFile(executable, binary, { mode: 0o755 });
  const output = execFileSync(executable, ['version'], { encoding: 'utf8' });
  const version = output.match(/\s(\d[\w.-]*)\s*$/)?.[1];
  if (!version) throw new Error(`Unexpected version output: ${output}`);
  await fsPromises.writeFile(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>${binaryName}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>
`);
};

const installBinary = async (browserKey, build, directory = path.join(defaultAppDirectory, 'PrivacyTests')) => {
  const { url, published, sha256 } = getDownload(browserKey, build);
  await fsPromises.mkdir(directory, { recursive: true });
  const staged = await fsPromises.mkdtemp(path.join(directory, '.install-'));
  try {
    const archive = path.join(staged, 'download.gz');
    console.log(`Downloading ${browserKey} from ${url}`);
    const date = buildDate(published, downloadFile(url, archive));
    await verifyChecksum(archive, sha256);
    const copy = path.join(staged, `${build.name}.app`);
    await bundleBinary(zlib.gunzipSync(await fsPromises.readFile(archive)), copy,
      macOSdefaultBrowserSettings[browserKey].binaryName);
    const destApp = path.join(directory, `${build.name}.app`);
    await fsPromises.rm(destApp, { recursive: true, force: true });
    await fsPromises.rename(copy, destApp);
    saveBuildDate(destApp, date);
    console.log(`Installed ${build.name}.app to ${directory}`);
  } finally {
    await fsPromises.rm(staged, { recursive: true, force: true });
  }
};

const installBuild = (browserKey, build) => {
  if (build.binary) return installBinary(browserKey, build);
  if (build.snapshots) return installFromZip(browserKey, build);
  return installFromDmg(browserKey, build);
};

const installBrowser = async (browserKey, install = installBuild, directory = defaultAppDirectory) => {
  const { browser } = parseBrowserKey(browserKey);
  const errors = [];
  for (const build of buildsFor(browser)) {
    try {
      if (build.url || build.page || build.repo || build.manifest || build.snapshots) await install(browser, build);
    } catch (error) {
      errors.push(error);
      console.warn(`${browser} ${build.channel} unavailable: ${error.message}`);
    }
    // Prefer a locally supplied build or an existing installation when offline.
    try {
      const current = installedBuild(browser, directory);
      if (current.channel === build.channel) {
        console.log(`Selected ${current.name} (${current.channel})`);
        return current;
      }
    } catch (error) {
      errors.push(error);
    }
  }
  throw new AggregateError(errors, `No available build of ${browser}`);
};

const removeBrowser = (browserKey) => {
  const { browser } = parseBrowserKey(browserKey);
  const build = installedBuild(browser);
  if (build.directory === defaultAppDirectory) {
    throw new Error(`Refusing to remove ${build.name} automatically`);
  }
  const appPath = path.join(build.directory, build.name + '.app');
  if (!fs.existsSync(appPath)) {
    throw new Error(`Browser "${browserKey}" is not installed at ${appPath}`);
  }
  fs.rmSync(appPath, { recursive: true });
  console.log(`Removed ${path.basename(appPath)} from ${build.directory}`);
};

const main = async () => {
  const { _, remove } = minimist(process.argv.slice(2), { boolean: ['remove'] });
  const browserKeys = _;
  if (browserKeys.length === 0) {
    console.error('Usage: node desktop-install [--remove] <browser> [browser...]');
    console.error('Examples: node desktop-install firefox  |  node desktop-install ardia helium');
    process.exit(1);
  }
  assertSupportedHost();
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

module.exports = { installBrowser, installBinary, installFromZip, snapshotUrl, bundleBinary, verifyChecksum, releaseAsset, ladybirdDownload };
