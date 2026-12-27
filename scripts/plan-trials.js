// Decide on Linux which browser trials need a macOS runner. Trials whose
// browser version is still current are copied from the previous report.
//
// node plan-trials --out-dir=../reused [--force]

const fs = require('node:fs');
const path = require('node:path');
const minimist = require('minimist');
const { macOSdefaultBrowserSettings, buildsFor, hasBaseVersion } = require('./desktop-constants');
const { ladybirdDownload, snapshotUrl } = require('./desktop-install');
const { readDesktopResults } = require('./render');

const TRIALS = [1, 2];

const fetchText = async url => {
  const headers = { 'User-Agent': 'Mozilla/5.0' };
  if (process.env.GITHUB_TOKEN && new URL(url).host === 'api.github.com') {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.text();
};

// A snapshot is named by commit position, so read the version file at its commit.
const snapshotVersion = async (snapshots, read) => {
  const revision = await read(`${snapshots}/LAST_CHANGE`);
  const commit = JSON.parse(await read(snapshotUrl(snapshots, revision, 'REVISIONS'))).got_revision;
  const file = await read(`https://raw.githubusercontent.com/chromium/chromium/${commit}/chrome/VERSION`);
  return file.match(/^MAJOR=(\d+)\nMINOR=(\d+)\nBUILD=(\d+)\nPATCH=(\d+)\s*$/)?.slice(1).join('.');
};

// The version of the first downloadable build, in the order the installer tries them.
const latestBuild = async (browser, read = fetchText) => {
  const build = buildsFor(browser).find(({ url, page, repo, manifest, snapshots }) =>
    url || page || repo || manifest || snapshots);
  let version;
  if (build.latest) {
    version = (await read(build.latest.url)).match(build.latest.pattern)?.[1];
  } else if (build.manifest) {
    version = ladybirdDownload(JSON.parse(await read(build.manifest))).version;
  } else if (build.snapshots) {
    version = await snapshotVersion(build.snapshots, read);
  } else if (build.repo) {
    const release = JSON.parse(await read(`https://api.github.com/repos/${build.repo}/releases/latest`));
    version = release.tag_name.replace(/^v/, '');
  }
  if (!version) throw new Error(`No published version for ${browser} ${build.channel}`);
  return { channel: build.channel, version };
};

// Brave reports its Chromium major version first. Safari Technology Preview
// reports its release number, then the Safari version.
const publishedVersion = (browser, reported) => {
  if (browser === 'brave') return reported.replace(/^\d+\.(?=1\.\d+\.\d+$)/, '');
  if (browser === 'safari') return reported.replace(/ \(.*\)$/, '');
  return reported;
};

const currentTrials = (report, browser, { channel, version }) => report.all_tests.filter(test =>
  test.browser === browser && test.channel === channel && !test.extension && test.runner === 'xcode-27' &&
  test.reportedVersion && publishedVersion(browser, test.reportedVersion) === version && hasBaseVersion(test) &&
  test.testResults && Object.keys(test.testResults).length).slice(0, TRIALS.length);

// Anything uncertain is tested.
const planTrials = async (report, latest = latestBuild) => {
  const browsers = Object.keys(macOSdefaultBrowserSettings);
  const plans = await Promise.all(browsers.map(async browser => {
    let reused = [];
    let reason = 'no previous report';
    if (report) {
      try {
        const build = await latest(browser);
        reused = currentTrials(report, browser, build);
        reason = `${build.channel} ${build.version}`;
      } catch (error) {
        reason = `version unknown: ${error.message}`;
      }
    }
    console.log(`${browser}: ${reason}, reusing ${reused.length} of ${TRIALS.length} trials`);
    return { browser, reused };
  }));
  return {
    // Order by trial so that one browser's jobs do not fill every runner slot.
    include: TRIALS.flatMap(trial => plans.filter(({ reused }) => !reused[trial - 1])
      .map(({ browser }) => ({ browser, trial }))),
    reused: plans.flatMap(({ browser, reused }) => reused.map((test, index) =>
      ({ name: `${browser}-${index + 1}.json`, test })))
  };
};

const main = async () => {
  const { 'out-dir': outDir, force } = minimist(process.argv.slice(2), { boolean: ['force'], string: ['out-dir'] });
  if (!outDir) throw new Error('Required: --out-dir=path');
  const { PREVIOUS_REPORT, GITHUB_OUTPUT } = process.env;
  let report;
  if (PREVIOUS_REPORT && !force) {
    try {
      report = readDesktopResults(PREVIOUS_REPORT);
    } catch (error) {
      console.warn('Cannot read the previous report, testing everything:', error.message);
    }
  }
  const { include, reused } = await planTrials(report);
  fs.mkdirSync(outDir, { recursive: true });
  for (const { name, test } of reused) {
    fs.writeFileSync(path.join(outDir, name), JSON.stringify({ ...report, all_tests: [test] }));
  }
  const output = `matrix=${JSON.stringify({ include })}\ncount=${include.length}\n`;
  if (GITHUB_OUTPUT) fs.appendFileSync(GITHUB_OUTPUT, output);
  console.log(output);
};

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { latestBuild, planTrials };
