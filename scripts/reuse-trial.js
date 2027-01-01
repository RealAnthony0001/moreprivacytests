const fs = require('node:fs');
const { DesktopBrowser } = require('./desktop');
const { isCurrentTrial } = require('./desktop-constants');
const { readDesktopResults } = require('./render');

const selectTrial = (report, browser, channel, version, trial) => {
  const pair = report.all_tests.filter(test =>
    test.browser === browser && test.channel === channel && !test.extension);
  if (!version || pair.length !== 2 || !pair.every(test =>
    test.runner === 'xcode-27' && test.reportedVersion === version && isCurrentTrial(test) &&
    test.testResults && Object.keys(test.testResults).length)) return;
  const selected = pair[trial - 1];
  if (selected) return { ...report, all_tests: [selected] };
};

const main = async () => {
  const [browser, trial] = process.argv.slice(2);
  const { PREVIOUS_REPORT, GITHUB_OUTPUT, RESULT_FILE } = process.env;
  if (!PREVIOUS_REPORT) return;
  const installed = new DesktopBrowser({ browser });
  const version = await installed.version();
  const result = selectTrial(readDesktopResults(PREVIOUS_REPORT), browser, installed.channel, version, Number(trial));
  if (!result) return;
  fs.writeFileSync(`../${RESULT_FILE}.json`, JSON.stringify(result));
  fs.appendFileSync(GITHUB_OUTPUT, 'reused=true\n');
  console.log(`Reusing ${browser} ${installed.channel} ${version} trial ${trial} from run ${process.env.PREVIOUS_RUN}`);
};

if (require.main === module) {
  main().catch(error => console.warn('Cannot reuse trial, running tests:', error.message));
}

module.exports = { selectTrial };
