const fs = require('node:fs');
const { killProcessAndDescendants, browserProfilePath } = require('./utils');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

const linuxDefaultBrowserSettings = {
  brave: { command: '/usr/bin/brave-browser-nightly', basedOn: 'chromium' },
  firefox: { command: '/usr/bin/firefox-nightly', basedOn: 'firefox' }
};

const windowsDefaultBrowserSettings = {
  brave: { command: 'C:/Program Files/BraveSoftware/Brave-Browser-Nightly/Application/brave.exe', basedOn: 'chromium' },
  firefox: { command: 'C:/Program Files/Firefox Nightly/firefox.exe', basedOn: 'firefox' }
};

const platform = os.platform();

const standardFlags = {
  chromium: {
    profile: '--user-data-dir=',
    other: [
      '--no-first-run',
      '--no-default-browser-check'
    ]
  },
  firefox: { profile: '--profile ', other: [] },
  webkit: { profile: '--profile ', other: [] }
};

let globalProxyUsageEnabled = false;
let globalProxyPort = null;

// Declares a class that represents a browser on Linux.
class DesktopBrowser {
  constructor ({ browser }) {
    this._defaults = platform === 'win32'
      ? windowsDefaultBrowserSettings[browser]
      : linuxDefaultBrowserSettings[browser];
    this._flags = standardFlags[this._defaults.basedOn];
    this._profilePath = browserProfilePath(browser);
    fs.mkdirSync(this._profilePath, { recursive: true });
    this._usingProxy = globalProxyUsageEnabled;
    this._pids = new Set();
    this._browser = browser;
    this.channel = 'nightly';
  }

  command () {
    const binary = path.normalize(this._defaults.command);
    const flags = [];
    flags.push(this._flags.profile + this._profilePath);
    for (const flag of this._flags.other) {
      flags.push(flag);
    }
    if (globalProxyUsageEnabled && this._defaults.basedOn === 'chromium') {
      flags.push(`--proxy-server="http://127.0.0.1:${globalProxyPort}/"`);
    }
    return { binary, flags };
  }

  env () {
    let result = { ...process.env, ...this._defaults.env };
    if (globalProxyUsageEnabled && this._defaults.basedOn === 'firefox') {
      result = {
        ...result,
        ...{
          http_proxy: '127.0.0.1',
          http_port: globalProxyPort
        }
      };
    }
    if (platform === 'win32' && globalProxyUsageEnabled) {
      result.http_proxy = `http://localhost:${globalProxyPort}`;
    }
    return result;
  }

  async launch (clean = true) {
    const { binary, flags } = this.command();
    const process = childProcess.execFile(binary, flags, { env: this.env() });
    this._pids.add(process.pid);
  }

  async version () {
    const { binary } = this.command();
    let versionString = childProcess.execFileSync(binary, ['--version']).toString()
      .replace(/^[^\d]+/, '').trim();
    if (this._browser === 'brave') {
      versionString = versionString.replace(/^\d+\./, '');
    }
    return versionString;
  }

  async openUrl (url) {
    if (this._usingProxy !== globalProxyUsageEnabled) {
      await this.restart();
      this._usingProxy = globalProxyUsageEnabled;
    }
    const { binary, flags } = this.command();
    const extendedFlags = [...flags, url];
    const process = childProcess.execFile(binary, extendedFlags, { env: this.env() });
    this._pids.add(process.pid);
  }

  async kill () {
    for (const pid of this._pids) {
      killProcessAndDescendants(pid);
    }
    this._pids.clear();
  }

  async restart () {
    await this.kill();
    await this.launch();
  }

  static async setGlobalProxyUsageEnabled (enabled, port = null) {
    if (platform === 'win32') {
      if (enabled) {
        // execSync(`netsh winhttp set proxy localhost:${port}`);
      } else {
        // execSync(`netsh winhttp reset proxy`);
      }
    } else {
      globalProxyUsageEnabled = enabled;
      globalProxyPort = port;
    }
  }
}

module.exports = { DesktopBrowser };
