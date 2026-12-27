const fs = require('fs');
const { execFileSync } = require('node:child_process');
const fsPromises = require('node:fs/promises');
const { join: joinDir } = require('path');
const { exec, execSync, execAsync, sleepMs, browserProfilePath, killProcessesWithPattern } = require('./utils');
const systemNetworkSettings = require('./system-network-settings');
const path = require('node:path');
const { macOSdefaultBrowserSettings, installedBuild } = require('./desktop-constants');
const { validateExtensionId, writeExternalExtension, enableInstalledExtension } = require('./chrome-extension');
const { openPage } = require('./blood-pages');

const defaultBinaryPath = 'Contents/MacOS';
const quitTimeoutMs = 30000;

const profileFlags = {
  chromium: '--no-first-run --no-default-browser-check --user-data-dir=',
  firefox: '-profile ',
  safari: undefined
};

const browserPath = browserValues => {
  const binaryName = browserValues.binaryName ?? browserValues.name;
  const appName = browserValues.name;
  const appDirFinal = browserValues.directory;
  const fullBinaryPath = joinDir(appDirFinal, `${appName}.app`, defaultBinaryPath);
  const executablePath1 = joinDir(fullBinaryPath, binaryName);
  const executablePath2 = joinDir(fullBinaryPath, appName);
  return fs.existsSync(executablePath1) ? executablePath1 : executablePath2;
};

// global state
let proxyUsageState = false;
let proxyPort = null;
let preferredNetworkService;

const firefoxPreferenceEntries = () => {
  const acceptedDate = Date.now().toString();
  return [
    ['termsofuse.acceptedVersion', 999],
    ['termsofuse.acceptedDate', acceptedDate],
    ['browser.termsofuse.prefMigrationCheck', true],
    ['trailhead.firstrun.didSeeAboutWelcome', true],
    ['security.enterprise_roots.enabled', true]
  ];
};

const setFirefoxPreferences = async (file, prefs) => {
  await fsPromises.mkdir(path.dirname(file), { recursive: true });
  let content = '';
  try {
    content = (await fsPromises.readFile(file)).toString();
  } catch (e) {
    if (e.code !== 'ENOENT') {
      throw e;
    }
  }
  for (const [prefName, prefValue] of prefs) {
    const formattedValue = typeof prefValue === 'string' ? `"${prefValue}"` : prefValue;
    const prefLine = `user_pref("${prefName}", ${formattedValue});`;
    const regex = new RegExp(`user_pref\\("${prefName}",[^;]+\\);`);
    if (regex.test(content)) {
      content = content.replace(regex, prefLine);
    } else {
      content += '\n' + prefLine;
    }
  }
  await fsPromises.writeFile(file, content);
};

const fixFirefoxPreferences = async (file) => {
  await setFirefoxPreferences(file, firefoxPreferenceEntries());
  console.log('fixed Firefox preferences in', file);
};

const fixSafari = channel => {
  const name = channel === 'dev' ? 'SafariTechnologyPreview' : 'Safari';
  execSync(`defaults write com.apple.${name} AlwaysRestoreSessionAtLaunch -bool false`);
  execSync(`defaults write com.apple.${name} OpenPrivateWindowWhenNotRestoringSessionAtLaunch -bool false`);
};

// The preview number is part of Apple's package ID, separate from Safari's version.
const safariPreviewVersion = (appPath, version) => {
  try {
    const info = execFileSync('pkgutil', ['--file-info', path.join(appPath, 'Contents/Info.plist')], { encoding: 'utf8' });
    const releases = [...info.matchAll(/^pkgid: com\.apple\.pkg\.SafariTechPreview(\d+)$/gm)];
    if (releases.length === 1) return `${releases[0][1]} (${version})`;
  } catch (error) {
    console.warn('Cannot read Safari Technology Preview receipt', error.message);
  }
  return version;
};

// Chromium's framework folder is named after its version. Brave names it after
// its own version, so find the Chromium version compiled into the framework.
const chromiumVersion = appPath => {
  const frameworks = path.join(appPath, 'Contents/Frameworks');
  const framework = fs.readdirSync(frameworks).find(name => name.endsWith(' Framework.framework'));
  if (!framework) throw new Error(`No Chromium framework in ${appPath}`);
  const current = fs.realpathSync(path.join(frameworks, framework, 'Versions/Current'));
  const version = path.basename(current);
  if (/^\d+\.0\.\d{4,}\.\d+$/.test(version)) return version;
  const major = version.match(/^\d+(?=\.)/)?.[0];
  if (!major) throw new Error(`Unexpected framework version ${version}`);
  const matches = execFileSync('grep', ['-a', '-o', '-E', `${major}\\.0\\.[0-9]{4,}\\.[0-9]+`,
    path.join(current, path.basename(framework, '.framework'))], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  const versions = [...new Set(matches.trim().split('\n'))];
  if (versions.length !== 1) throw new Error(`Several Chromium versions in ${framework}: ${versions.join(', ')}`);
  return versions[0];
};

// A Browser object represents a browser we run tests on.
class DesktopBrowser {
  constructor ({ browser, executablePath, appDir, extension }) {
    Object.assign(this, { browser });
    this._defaults = { ...macOSdefaultBrowserSettings[browser], ...installedBuild(browser, appDir) };
    this.channel = this._defaults.channel;
    this._extensionId = extension ? validateExtensionId(extension) : undefined;
    this._extensionAcknowledged = false;
    if (this._extensionId && this._defaults.basedOn !== 'chromium') {
      throw new Error(
        `--extension requires a Chromium-based browser such as Brave (got ${browser}).`);
    }
    this._version = undefined;
    this._path = executablePath ?? browserPath(this._defaults);
    this._appPath = this._path.split('.app')[0] + '.app';
    this._appName = this._defaults.name;
    const profileCommand = profileFlags[this._defaults.basedOn];
    this._profilePath = profileCommand ? browserProfilePath(browser, this.channel) : undefined;
    if (browser === 'ardia') {
      // Ardia uses its own profile root and macOS URL dispatch.
      this._profilePath = browserProfilePath(browser, this.channel);
      this._openUrlCommand = `open -a "${this._appPath}"`;
      this._launchCommand = `${this._openUrlCommand} --env ARDIA_DATA_DIR="${this._profilePath}"`;
    } else if (browser === 'blood') {
      // Headless: one shared browser keeps its profile, and pages open over DevTools.
      this._profilePath = browserProfilePath(browser, this.channel);
      this._command = `exec "${this._path}" serve --cdp --shared --no-first-page --port=0 --user-data-dir="${this._profilePath}"`;
    } else if (this._defaults.useOpen) {
      const openApp = `open -a "${this._appPath}"`;
      this._openUrlCommand = openApp;
      this._launchCommand = openApp;
    } else {
      const flags = `${profileCommand}"${this._profilePath}"`;
      this._command = `"${this._path}" ${flags}`.trim();
    }
    // macOS can restart SafariSyncService and CacheDeleteExtension after Safari quits.
    this._processName = browser === 'safari'
      ? '^' + this._path.replaceAll('.', '[.]') + '( |$)'
      : this._appPath.replaceAll('.', '[.]') + '/Contents/';
  }

  // Returns matching process lines (empty if none). Logs pgrep output.
  // Match the bundle because different channels can share executable names.
  async _logRunningProcesses (when) {
    const name = this._processName;
    try {
      const { stdout } = await execAsync(`pgrep -fl ${JSON.stringify(name)}`);
      const processes = stdout.trim().split('\n').filter(line => {
        if (!line) {
          return false;
        }
        const procName = line.replace(/^\d+\s+/, '');
        return !/Updater$/i.test(procName);
      });
      console.log(`pgrep ${name} (${when}):`, processes.length ? processes : '(none)');
      return processes;
    } catch (e) {
      if (e.code === 1) {
        console.log(`pgrep ${name} (${when}): (none)`);
        return [];
      }
      console.log(`pgrep ${name} (${when}): error`, e.message);
      throw e;
    }
  }

  // Launch the browser.
  async launch (clean = true) {
    console.log(`launch: ${this.browser} (clean=${clean})`);
    console.log(this._defaults);
    if (clean && this._profilePath) {
      // Delete old profiles if they exist.
      console.log(`Deleting any old ${this._profilePath}`);
      await fsPromises.rm(this._profilePath, { recursive: true, force: true, maxRetries: 3 });
      // A wiped profile must re-acknowledge an External Extensions install.
      this._extensionAcknowledged = false;
    }
    if (this.browser === 'firefox') {
      await fixFirefoxPreferences(path.join(this._profilePath, 'prefs.js'));
    }
    if (this.browser === 'safari') {
      fixSafari(this.channel);
    }
    // After a clean wipe, and again on every relaunch. Chrome installs from
    // this file once and keeps the extension's state while the file remains.
    if (this._extensionId) {
      await writeExternalExtension(this._profilePath, this._extensionId);
    }
    let launchCommand = this._launchCommand ?? this._command;
    if (this.browser === 'blood') {
      // A port left by the previous launch would send pages to a dead server.
      await fsPromises.rm(path.join(this._profilePath, 'DevToolsActivePort'), { force: true });
      // Blood Browser ignores the macOS proxy settings.
      if (proxyPort) launchCommand += ` --proxy-server=http://127.0.0.1:${proxyPort}`;
    }
    // Debugging port only until this profile enables the extension. Later
    // launches use the same flags as a stock run.
    if (this._extensionId && !this._extensionAcknowledged) {
      launchCommand += ' --remote-debugging-port=0 chrome://extensions';
    }
    this._process = exec(launchCommand, this._defaults.useOpen ? {} : { env: this._defaults.env });
    await sleepMs(this._defaults.postLaunchDelay ?? 2000);
    await this._logRunningProcesses('after launch');
    // Enable after every launch that still needs it, including DNS's clean start.
    await this.acknowledgeExtension();
  }

  // Turn on an externally installed extension in this running browser.
  // No-op once the profile has acknowledged it.
  async acknowledgeExtension () {
    if (!this._extensionId || this._extensionAcknowledged) {
      return;
    }
    if (!this._process) {
      throw new Error('browser not launched');
    }
    await enableInstalledExtension({
      userDataDir: this._profilePath,
      extensionId: this._extensionId
    });
    // Let the service worker finish startup work
    // before tests run; slow CI VMs otherwise race the first cookie probes.
    console.log('acknowledgeExtension: settling 10s after enable');
    await sleepMs(10000);
    this._extensionAcknowledged = true;
  }

  // Get the browser version from Info.plist (reliable right after install;
  // unlike mdls, does not depend on Spotlight indexing).
  async version () {
    if (!this._version) {
      this._version = execSync(
        `defaults read "${this._appPath}/Contents/Info" CFBundleShortVersionString`
      ).toString().trim();
      if (this.browser === 'safari' && this.channel === 'dev') {
        this._version = safariPreviewVersion(this._appPath, this._version);
      }
    }
    return this._version;
  }

  // The version of the browser this one is built from, null if it cannot be
  // read, or undefined if it has no base.
  baseVersion () {
    if (!this._defaults.base) return undefined;
    try {
      return chromiumVersion(this._appPath);
    } catch (error) {
      console.warn(`Cannot read the base version of ${this.browser}:`, error.message);
      return null;
    }
  }

  // Open the url in a new tab.
  async openUrl (url) {
    if (!this._process) {
      throw new Error('browser not launched');
    }
    console.log(`openUrl: ${this.browser}`, url);
    if (this.browser === 'blood') {
      await openPage(this._profilePath, url);
      return;
    }
    const openUrlCommand = this._openUrlCommand ?? this._command;
    exec(`${openUrlCommand} "${url}"`);
  }

  async _forceKill (signal = 'KILL') {
    console.log(`kill: sending ${signal} to ${this._processName}`);
    try {
      await execAsync(`pkill -${signal} -f ${JSON.stringify(this._processName)}`);
    } catch (e) {
      // Ignore exit 1: browser may already be gone.
      if (e.code !== 1) {
        throw e;
      }
    }
  }

  // Close the browser. force skips AppleScript: a modal permission dialog
  // does not answer quit, and that wait would burn minutes before pkill.
  // Firefox-family always pkill: soft quit can leave Tor's firefox alive or
  // hang on TCC mic modals from AudioContext. Fail closed: if the process is
  // still alive after the first attempt, force-kill once more; if it still
  // survives, throw instead of relaunching into a half-dead browser.
  // A quit request that never returns is also cut off, then force-killed.
  async kill (force = false, run = execAsync) {
    console.log(`kill: ${this.browser} (${this._appName})`);
    if (force || this._defaults.usePkill || this._defaults.basedOn === 'firefox') {
      await this._forceKill();
    } else if (this.browser === 'blood') {
      // No app to quit with AppleScript. TERM lets it save the profile.
      await this._forceKill('TERM');
    } else {
      try {
        await run(`osascript -e 'quit app "${this._appPath}"'`,
          { timeout: quitTimeoutMs, killSignal: 'SIGKILL' });
      } catch (e) {
        const detail = e.killed ? `no reply after ${quitTimeoutMs / 1000} s` : String(e.stderr || e.message);
        // (-600) = app not running. Anything else (e.g. AppleEvent timeout
        // -1712) falls back to pkill so warm-up/teardown can't hang the job.
        if (!detail.includes('(-600)')) {
          console.log(`kill: osascript quit failed (${detail.trim()}); falling back to pkill`);
          await this._forceKill();
        }
      }
    }
    await sleepMs(5000);
    let remaining = await this._logRunningProcesses('after kill');
    if (remaining.length > 0) {
      console.log(`kill: ${remaining.length} ${this._processName} process(es) still alive; force-killing`);
      await this._forceKill();
      await sleepMs(2000);
      remaining = await this._logRunningProcesses('after force-kill retry');
      if (remaining.length > 0) {
        throw new Error(
          `kill: ${this.browser} still running after force-kill: ${remaining.join('; ')}`);
      }
    }
  }

  // Restart the browser with same profile.
  async restart (clean = false) {
    console.log(`restart: ${this.browser} (clean=${clean})`);
    await this.kill();
    await this.launch(clean);
  }

  async setPref (prefName, prefValue) {
    console.log('setting pref: ', prefName, prefValue);
    const prefsPath = path.join(this._profilePath, 'prefs.js');
    const buf = await fsPromises.readFile(prefsPath);
    const rawString = buf.toString();
    // JSON.stringify keeps strings quoted and leaves numbers/booleans bare
    // (needed for prefs like ui.prefersReducedMotion).
    const regex = new RegExp(`user_pref\\("${prefName}",\\s*[\\s\\S]*?\\)`, 'g');
    const finalPrefLine = `user_pref("${prefName}", ${JSON.stringify(prefValue)})`;
    let finalString;
    if (rawString.match(regex)) {
      finalString = rawString.replace(regex, finalPrefLine);
    } else {
      finalString = rawString + '\n' + finalPrefLine;
    }
    await fsPromises.writeFile(prefsPath, finalString);
  }

  static async setGlobalProxyUsageEnabled (enabled, port = null) {
    if (enabled === proxyUsageState) {
      return;
    }
    proxyUsageState = enabled;
    proxyPort = enabled ? port : null;
    preferredNetworkService ??= systemNetworkSettings.getPreferredNetworkService();
    const setting = { enabled };
    if (enabled) {
      Object.assign(setting, { domain: '127.0.0.1', port });
    }
    systemNetworkSettings.setProxies(preferredNetworkService,
      { web: setting, secureweb: setting });
    // Wait for proxy settings to propagate.
    await sleepMs(1000);
  }

  static async countActiveVpns () {
    try {
      const response = execSync('ifconfig -v | grep "type:VPN"').toString();
      const lines = response.split('\n').map(line => line.trim()).filter(line => line.length > 0);
      console.log(lines);
      return lines.length;
    } catch (e) {
      return 0;
    }
  }

  static async captureScreenshot (outputPath) {
    await execAsync(`screencapture -x "${outputPath}"`);
    console.log(`screenshot: wrote ${outputPath}`);
  }

  static getScreenResolution () {
    const response = execSync('system_profiler SPDisplaysDataType | grep "UI Looks like:"').toString();
    const [, width, height] = response.match(/(\d+)\sx\s(\d+)/);
    return { width: parseInt(width), height: parseInt(height) };
  }

  static killAll (browserNames) {
    const appNames = browserNames.flatMap(browser => {
      try {
        return [new DesktopBrowser({ browser })._processName];
      } catch {
        return [];
      }
    });
    if (!appNames.length) return;
    console.log(appNames);
    killProcessesWithPattern(appNames.join('|'));
  }
}

module.exports = { DesktopBrowser };
