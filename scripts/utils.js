// # General utility functions for javascript

const fs = require('fs');
const YAML = require('yaml');
const childProcess = require('child_process');
const datauri = require('datauri/sync');
const path = require('node:path');
const os = require('node:os');
const util = require('util');

const execAsync = util.promisify(require('child_process').exec);

const sleepMs = (t) => new Promise((resolve, reject) => setTimeout(resolve, t));

const execSync = (command, options) => {
  console.log(command);
  return childProcess.execSync(command, options);
};

const exec = (command, options) => {
  console.log(command);
  return childProcess.exec(command, options);
};

// Returns an list of the PIDs for immediate children
const childProcesses = (pid) => {
  try {
    const list = childProcess.execSync(`pgrep -P ${pid}`).toString();
    return list.split(/\s+/).filter(s => s.length > 0).map(s => parseInt(s));
  } catch (e) {
    return [];
  }
};

// Returns all processes that are descendants of PID, including
// the original PID itself.
const descendantProcesses = (pid) => {
  const children = childProcesses(pid);
  const descendants = children.map(descendantProcesses).flat();
  return [pid, ...descendants];
};

// Kill all processes in the list of PIDs.
const killProcesses = (pids) => {
  pids.forEach(pid => {
    try {
      process.kill(pid, process.SIGTERM);
    } catch (e) {
      // console.log(e);
    }
  });
};

// Kill a process and all of its descendants (children first, parent last).
const killProcessAndDescendants = (pid) => {
  killProcesses(descendantProcesses(pid).reverse());
};

const killProcessesWithPattern = (pattern) => {
  execSync(`pkill -f "${pattern}"`);
};

// Read a YAML file from disk.
const readYAMLFile = (file) => {
  const fileContents = fs.readFileSync(file, 'utf8');
  return YAML.parse(fileContents);
};

const dataUriFromFile = filePath => datauri(path.join(__dirname, filePath)).content;

const { macOSdefaultBrowserSettings } = require('./desktop-constants');

const parseBrowserKey = key => {
  const browser = String(key).replace(/-nightly$/, '');
  if (!Object.hasOwn(macOSdefaultBrowserSettings, browser)) {
    throw new Error(`Unknown browser: ${key}`);
  }
  return { browser };
};

// Pin the OS version in CI while allowing local Apple Silicon Macs.
const assertSupportedHost = ({
  platform = os.platform(),
  arch = process.arch,
  ci = process.env.GITHUB_ACTIONS === 'true',
  release = () => childProcess.execSync('sw_vers -productVersion').toString().trim()
} = {}) => {
  if (platform !== 'darwin' || arch !== 'arm64') {
    throw new Error(`Tests require macOS on Apple Silicon (arm64), not ${platform} ${arch}`);
  }
  if (!ci) return;
  const version = release();
  if (version.split('.')[0] !== '27') {
    throw new Error(`Tests require macOS 27, not macOS ${version}`);
  }
};

// Browser profiles live under the system temp dir
const browserProfilePath = (browser, channel = 'nightly') => {
  const name = `${browser}_${channel}_profile`;
  return path.join(os.tmpdir(), 'privacytests.org', 'profiles', name);
};

module.exports = {
  assertSupportedHost,
  sleepMs,
  execSync,
  exec,
  execAsync,
  killProcessAndDescendants,
  killProcessesWithPattern,
  readYAMLFile,
  dataUriFromFile,
  parseBrowserKey,
  browserProfilePath
};
