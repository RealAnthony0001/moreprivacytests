const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { macOSdefaultBrowserSettings } = require('./desktop-constants');
const { readDesktopResults } = require('./render');

const { buildDate } = require('./build-date');

const releasePath = (browser, version) => {
  if (!/^[0-9][a-zA-Z0-9.-]*$/.test(version)) return;
  if (browser === 'ardia') return `ardia-browser/ardia/releases/tags/v${version}`;
  if (browser === 'blood') return `context-dot-dev/blood-browser/releases/tags/v${version}`;
  if (browser === 'brave') return `brave/brave-browser/releases/tags/v${version.replace(/^\d+\.(?=1\.\d+\.\d+$)/, '')}`;
  if (browser === 'helium') return `imputnet/helium-macos/releases/tags/${version}`;
  if (browser === 'ladybird') return `LadybirdBrowser/ladybird/releases/tags/${version}`;
};

const lookupRelease = endpoint => execFileSync('gh', [
  'api', 'repos/' + endpoint, '--jq', '.published_at'
], { encoding: 'utf8' }).trim();

const dateReport = (report, lookup = lookupRelease) => {
  const dates = new Map();
  for (const row of report.all_tests) {
    const endpoint = releasePath(row.browser, row.reportedVersion);
    if (!endpoint || row.buildDate?.source === 'publisher') continue;
    if (!dates.has(endpoint)) {
      dates.set(endpoint, undefined);
      try {
        dates.set(endpoint, buildDate(lookup(endpoint), ''));
      } catch (error) {
        console.warn('Cannot verify release date:', error.message);
      }
    }
    if (dates.get(endpoint)) row.buildDate = dates.get(endpoint);
  }
  for (const row of report.all_tests) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.buildDate?.date)) {
      throw new Error(`Missing release date for ${row.browser} ${row.reportedVersion}. Keeping the existing site.`);
    }
  }
  return report;
};

const completeReport = (current, history) => {
  const missing = new Set(Object.keys(macOSdefaultBrowserSettings));
  const rows = current.all_tests.filter(row => !row.extension && row.reportedVersion &&
    row.testResults && Object.keys(row.testResults).length);
  for (const row of rows) missing.delete(row.browser);
  if (missing.size) {
    for (const report of history) {
      for (const browser of missing) {
        const trials = report.all_tests.filter(row => row.browser === browser &&
          !row.extension && row.reportedVersion && row.testResults && Object.keys(row.testResults).length);
        if (!trials.length) continue;
        rows.push(...trials);
        missing.delete(browser);
      }
      if (!missing.size) break;
    }
  }
  if (missing.size) throw new Error(`No saved results for ${[...missing].join(', ')}. Keeping the existing site.`);
  return { ...current, all_tests: rows };
};

function * previousReports (source) {
  const { PREVIOUS_REPORT, PREVIOUS_RUN, GITHUB_REPOSITORY, RUNNER_TEMP } = process.env;
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });
  if (PREVIOUS_REPORT) yield readDesktopResults(PREVIOUS_REPORT);
  for (let page = 1; ; page++) {
    const endpoint = `repos/${GITHUB_REPOSITORY}/actions/workflows/desktop-tests.yml/runs?branch=main&per_page=100&page=${page}`;
    const runs = JSON.parse(gh('api', endpoint, '--jq', '[.workflow_runs[] | {id,status}]'));
    for (const { id, status } of runs) {
      if (id >= Number(source) || String(id) === PREVIOUS_RUN || status !== 'completed') continue;
      const dir = path.join(RUNNER_TEMP, String(id));
      try {
        gh('run', 'download', String(id), '--repo', GITHUB_REPOSITORY, '--name', 'rendered-pages', '--dir', dir);
        yield readDesktopResults(path.join(dir, 'desktop.json'));
      } catch (error) {
        console.warn(`Skipping unavailable report ${id}: ${error.message}`);
      }
    }
    if (runs.length < 100) break;
  }
}

if (require.main === module) {
  const [file, source] = process.argv.slice(2);
  fs.writeFileSync(file, JSON.stringify(dateReport(completeReport(readDesktopResults(file), previousReports(source)))));
}

module.exports = { completeReport, previousReports, dateReport };
