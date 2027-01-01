/* eslint-disable camelcase */

// imports
const fs = require('fs');
const path = require('path');
const fileUrl = require('file-url');
const open = require('open');
const minimist = require('minimist');
const template = require('./template.js');
const _ = require('lodash');
const { readYAMLFile, dataUriFromFile } = require('./utils.js');
const {
  preloadExtensionDisplay,
  extensionDisplayInfoSync
} = require('./extension-render.js');
const cleaner = require('clean-html');
const { HtmlValidate } = require('html-validate');

const cleanHtml = async (content) => {
  const step1 = await new Promise(resolve => cleaner.clean(content,
    { wrap: 0, 'preserve-tags': ['script', 'style', 'pre'] },
    resolve));
  // Remove trailing whitespace:
  const step2 = step1.replaceAll(/\s+\n/g, '\n');
  return step2;
};

const escapeHtml = str => str.replace(/[&<>'"]/g,
  tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag]));

// The names used by browser-logos for nightly browsers.
const { macOSdefaultBrowserSettings, buildsFor } = require('./desktop-constants');
const nightlyIconNames = {
  brave: 'brave-nightly',
  firefox: 'firefox-nightly',
  safari: 'safari-technology-preview'
};

// Returns a data: URI browser logo for the given browser.
const browserLogoDataUri = _.memoize(browserIconName => {
  let iconUri;
  try {
    iconUri = dataUriFromFile(`node_modules/@browser-logos/${browserIconName}/${browserIconName}_128x128.png`);
    return iconUri;
  } catch (e) {
    try {
      return dataUriFromFile(`../assets/icons/${browserIconName}.png`);
    } catch (e) {
      return dataUriFromFile('../assets/icons/unknown.svg');
    }
  }
});

// Deep-copy a JSON structure (by value)
const deepCopy = (json) => JSON.parse(JSON.stringify(json));

// An HTML table with styling
const htmlTable = ({ headers, body, className }) => {
  const elements = [];
  elements.push(`<table class="${className}">`);
  if (headers) {
    elements.push(`<colgroup><col class="label-column"><col class="browser-column" span="${headers.length - 1}"></colgroup>`);
  }
  elements.push('<tbody>');
  elements.push('<tr>');
  if (headers) {
    for (const header of headers) {
      elements.push(`<th class="table-header" scope="col">${header}</th>`);
    }
  }
  elements.push('</tr>');
  let firstSubheading = true;
  for (const row of body) {
    elements.push('<tr>');
    for (const item of row) {
      if (item.subheading) {
        const description = (item.description ?? '').replaceAll(/\s+/g, ' ').trim();
        className = firstSubheading ? 'first subheading' : 'subheading';
        elements.push(`
        <th colspan="${headers.length}" class="${className} tooltipParent">
          <div>
            <span class="subheading-title">${escapeHtml(item.subheading)}</span>
            <span class="tagline">${item.tagline}</span>
          </div>
          <pre class="tooltipText">${escapeHtml(description)}</pre>
        </th>`);
        firstSubheading = false;
      } else {
        elements.push(`${item}`);
      }
    }
    elements.push('</tr>');
  }
  elements.push('</tbody>');
  elements.push('</table>');
  return elements.join('');
};

// An inline script that shows a tooltip if the user clicks on any table element
const tooltipScript = `
  const table = document.querySelector(".comparison-table");
  let visibleTooltip = null;
  const hide = () => {
    if (visibleTooltip) {
      visibleTooltip.style.display = "none";
      visibleTooltip.parentElement.style.backgroundColor = "";
      visibleTooltip = null;
    }
  }
  const show = (tooltip) => {
    hide();
    const viewportWidth = document.documentElement.clientWidth;
    tooltip.style.display = "block";
    tooltip.parentElement.style.backgroundColor = "#ffa";
    const tooltipRight = tooltip.getClientRects()[0].right;
    const tableRight = table.getClientRects()[0].right;
    const overflowX = tooltipRight- tableRight + 8;
    if (overflowX > 0) {
      tooltip.style.transform="translate(" + (-overflowX) +"px, -12px)";
    }
    // A section title stays on screen while its cell scrolls off to the left.
    if (tooltip.parentElement.classList.contains("subheading")) {
      const cellLeft = tooltip.parentElement.getClientRects()[0].left;
      tooltip.style.transform="translate(" + Math.max(0, -cellLeft) +"px, -12px)";
    }
    visibleTooltip = tooltip;
  }
  document.addEventListener("mousedown", e => {
    if (e.button !== 0) {
      return;
    }
    const tooltipParent = e.composedPath().filter(element => element.classList?.contains("tooltipParent"))[0];
    if (tooltipParent) {
      const tooltip = tooltipParent.querySelector(".tooltipText");
      if (tooltip) {
        tooltip === visibleTooltip ? hide() : show(tooltip);
      }
    } else if (e.target.classList.contains("tooltipText")) {
      hide();
    } else {
      hide();
    }
  });
  //document.addEventListener("scroll", hide);
`;

// Both Safari trials in run 50518387526 used Apple's SafariTechPreview259
// package before the runner recorded the release number.
const displayVersion = ({ browser, channel, reportedVersion, timeStarted }) =>
  browser === 'safari' && channel === 'dev' && reportedVersion === '27.0' &&
      ['2026-12-19T17:53:04.259Z', '2026-12-19T17:39:29.514Z'].includes(timeStarted)
    ? '259 (27.0)'
    : reportedVersion;

// The browser this one is built from, and its version if the trial recorded it.
const baseBrowser = ({ browser, baseVersion }) =>
  escapeHtml([macOSdefaultBrowserSettings[browser]?.base, baseVersion].filter(Boolean).join(' '));

// Takes the results for tests on a specific browser,
// and returns an HTML fragment that identifies the browser
// in the header of its column.
const resultsToDescription = ({ browser, channel, prefs, extension }) => {
  const preview = browser === 'safari' && channel === 'dev';
  const label = preview
    ? 'Technology Preview'
    : macOSdefaultBrowserSettings[browser]?.builds?.[channel]?.label ?? channel;
  const icon = preview || channel === 'nightly' ? nightlyIconNames[browser] ?? browser : browser;
  let finalText = `
  <img class="browser-logo-image" alt="" src="${browserLogoDataUri(icon)}" width="28" height="28">
  <span class="browser-name">${browser}</span>
  <span class="browser-channel">${label || ''}</span>`;
  if (prefs) {
    for (const key of Object.keys(prefs).sort()) {
      if (key !== 'extensions.torlauncher.prompt_at_startup') {
        finalText += `<span class="browser-channel">${key}: ${prefs[key]}</span>`;
      }
    }
  }
  if (extension) {
    const { shortName, version, logoDataUri } = extensionDisplayInfoSync(extension);
    finalText += '<span class="extension">';
    if (logoDataUri) {
      finalText += `<img class="browser-logo-image" alt="" src="${logoDataUri}" width="28" height="28">`;
    }
    finalText += `<span class="browser-name">${escapeHtml(shortName)}</span>`;
    if (version) {
      finalText += `<span class="browser-channel">${escapeHtml(version)}</span>`;
    }
    finalText += '</span>';
  }
  return finalText;
};

// Returns the build's release date as HTML, or an empty string if unknown.
const releaseDate = ({ buildDate }) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(buildDate?.date)) return '';
  const estimated = buildDate.source !== 'publisher';
  const label = estimated ? 'Estimated release date from installer Last-Modified' : 'Release date';
  return `${estimated ? '<span aria-hidden="true">≈&nbsp;</span><span class="visually-hidden">Estimated </span>' : ''}<time class="build-date" datetime="${buildDate.date}" title="${label} (UTC)">${buildDate.date}</time>`;
};

const testDate = ({ timeStarted }) =>
  process.env.PAGES_REPORT && /^\d{4}-\d{2}-\d{2}T/.test(timeStarted) ? timeStarted.slice(0, 10) : '';

const allHaveValue = (x, value) => {
  return Array.isArray(x) ? x.every(item => item === value) : x === value;
};

// Generates a table cell which indicates whether
// a test passed, and includes the tooltip with
// more information.
const testBody = ({ passed, testFailed, tooltip, unsupported }, counts) => {
  const allUnsupported = allHaveValue(unsupported, true);
  const allTestFailed = allHaveValue(testFailed, true);
  const anyDidntPass = Array.isArray(passed) ? passed.some(x => x === false) : (passed === false);
  const markerClass = allUnsupported ? 'na' : (allTestFailed ? 'test-failed' : (anyDidntPass ? 'bad' : 'good'));
  if (markerClass === 'good') counts.passed++;
  if (markerClass === 'bad') counts.failed++;
  const altText = allUnsupported ? 'Unsupported' : (allTestFailed ? 'Test failed' : (anyDidntPass ? 'Failed' : 'Passed'));
  return `<td class='tooltipParent'><img alt='${altText}' src='' class='dataPoint ${markerClass}'
>
<pre class="tooltipText">${escapeHtml(tooltip)}</pre></td>`;
};
//  ${allUnsupported ? '&ndash;' : '&nbsp;'}
const tooltipFunctions = {};

// Device fingerprinting tooltips: value-based probes show collected values
// (compared across platforms at aggregate time); legacy rows use simple.
tooltipFunctions.device_fingerprinting = deviceFingerprintingItem =>
  tooltipFunctions.simple(deviceFingerprintingItem);

// Settings fingerprinting: values collected under OS settings A vs B
// (includes Screen width/height from the separate screen A/B harness).
tooltipFunctions.settings_fingerprinting = settingsItem =>
  tooltipFunctions.simple(settingsItem);

const joinIfArray = x => {
  const isArray = Array.isArray(x);
  const joined = isArray ? x.join(', ') : x;
  const final = isArray && x[0] && x[0].length > 10 ? '\n' + joined.replaceAll(', ', ',\n') : joined;
  return final;
};

// For simple tests, creates a tooltip that shows detailed results.
tooltipFunctions.simple = (result) => {
  let text = '';
  for (const key in result) {
    if (key !== 'description') {
      text += `${key}: ${joinIfArray(result[key])}\n`;
    }
  }
  return text.trim();
};

tooltipFunctions.crossSite = (
  { write, read, readSameFirstParty, readDifferentFirstParty, passed, testFailed, unsupported }
) => {
  return `
write: ${write}

read: ${read}

result, same first party: ${joinIfArray(readSameFirstParty)}

result, different first party: ${joinIfArray(readDifferentFirstParty)}

unsupported: ${joinIfArray(unsupported)}

passed: ${joinIfArray(passed)}

test failed: ${joinIfArray(testFailed)}
`.trim();
};

tooltipFunctions.crossSession = (
  { write, read, readSameSession, readDifferentSession, passed, testFailed, unsupported }
) => {
  return `
write: ${write}

read: ${read}

result, same session: ${joinIfArray(readSameSession)}

result, different session: ${joinIfArray(readDifferentSession)}

unsupported: ${joinIfArray(unsupported)}

passed: ${joinIfArray(passed)}

test failed: ${joinIfArray(testFailed)}
`.trim();
};

const resultsSection = ({ bestResults, counts, category, tooltipFunction }) => {
  //  console.log(results);
  const section = [];
  const resultMaps = bestResults
    .map(m => m.testResults[category]);
  // Saved results of one browser can lack tests that were added later.
  const allRows = Object.assign({}, ...resultMaps);
  // Dropped probes still present in older collected JSON (always-pass / no signal).
  const omittedRowNames = new Set(['Math.tanh(0.123)']);
  const rowNames = Object.keys(allRows)
    .filter(name => !omittedRowNames.has(name))
    .sort(Intl.Collator().compare);
  for (const rowName of rowNames) {
    const row = [];
    const description = allRows[rowName].description ?? '';
    row.push(`<td class="tooltipParent">
                <div>${rowName}</div>
                <pre class="tooltipText">${escapeHtml(description)}</pre>
              </td>`);
    for (const [index, resultMap] of resultMaps.entries()) {
      try {
        // Optional probes (e.g. Screen width/height) may be absent on some
        // runners/SKUs even after aggregation across trials.
        if (!resultMap?.[rowName]) {
          row.push(testBody({
            passed: undefined,
            testFailed: false,
            tooltip: 'No data for this browser.',
            unsupported: true
          }, counts[index]));
          continue;
        }
        const tooltip = tooltipFunction(resultMap[rowName]);
        const { passed, testFailed, unsupported } = resultMap[rowName];
        row.push(testBody({ passed, testFailed, tooltip, unsupported }, counts[index]));
      } catch (e) {
        console.log('----', rowName, resultMap[rowName]);
        console.log(e, category, rowName, resultMap, resultMap[rowName]);
        throw e;
      }
    }
    section.push(row);
  }
  return section;
};

const change = (current, previous) => {
  if (previous === undefined) return '';
  const delta = current - previous;
  return ` <span class="count-change">(${delta > 0 ? '+' : delta < 0 ? '−' : ''}${Math.abs(delta)})</span>`;
};

const resultCounts = ({ passed, failed }, previous) => `
  <span class="result-counts">
    <span title="Passed"><img class="good" alt="Passed" src=""> ${passed}${change(passed, previous?.passed)}</span>
    <span title="Failed"><img class="bad" alt="Failed" src=""> ${failed}${change(failed, previous?.failed)}</span>
  </span>`;

// Rows of details about each column, shown below the sticky header.
// Rows without any values are left out.
const detailRows = (rows) => rows
  .filter(([, values]) => values.some(Boolean))
  .map(([name, values]) => [
    `<th class="detail" scope="row">${name}</th>`,
    ...values.map(value => `<td class="detail">${value}</td>`)
  ]);

const resultsToTable = (results, title, subtitle, desktopOnly, testMyBrowser, extensions, previousCounts) => {
  const bestResults = results
    .filter(m => m.testResults)
    //  .filter(m => m["testResults"]["supercookies"])
    .sort((m1, m2) => m1.browser ? m1.browser.localeCompare(m2.browser) : -1);
  const counts = bestResults.map(() => ({ passed: 0, failed: 0 }));
  const headers = bestResults.map(result => resultsToDescription(result));
  headers.unshift(`<h1 class="title">${title}</h1><span class="subtitle">${subtitle}</span>`);
  let body = [];
  if (bestResults.length === 0) {
    return [];
  }
  const sections = readYAMLFile('../assets/copy/sections.yaml');
  for (const { category, name, description, tagline, tooltipType } of sections) {
    if (!(!desktopOnly && ['tracker_cookies', 'dns'].includes(category)) &&
        !(testMyBrowser && ['session_1p', 'session_3p', 'dns', 'tracker_cookies'].includes(category))) {
      const sectionRows = resultsSection({
        bestResults,
        counts,
        category,
        tooltipFunction: tooltipFunctions[tooltipType]
      });
      if (sectionRows.length === 0) {
        continue;
      }
      // Extensions page compares add-ons, not browsers.
      const sectionTagline = extensions
        ? tagline.replaceAll('Which browsers', 'Which extensions')
        : tagline;
      body.push([{ subheading: name, description, tagline: sectionTagline }]);
      body = body.concat(sectionRows);
    }
  }
  const byBrowser = new Map();
  counts.forEach((count, index) => {
    const { browser, channel } = bestResults[index];
    const key = `${browser}/${channel}`;
    const previous = previousCounts?.get(key);
    headers[index + 1] += resultCounts(count, previous);
    byBrowser.set(key, count);
  });
  const details = detailRows([
    [extensions ? 'Browser version' : 'Version', bestResults.map(result => escapeHtml(displayVersion(result) || '???'))],
    ['Based on', bestResults.map(baseBrowser)],
    ['Released', bestResults.map(releaseDate)],
    ['Tested', bestResults.map(testDate)]
  ]);
  return { headers, body: [...details, ...body], byBrowser };
};

// Create the title HTML for a results table.
const tableTitleHTML = (title) => `
  <span class="table-title">${title}</span>`;

// Create dateString from the given date and time string.
const dateString = (dateTime) => {
  const dateTimeObject = new Date(dateTime);
  return dateTimeObject.toISOString().split('T')[0];
};

// Creates the content for a page.
const content = (results, jsonFilename, title, testMyBrowser, extensions) => {
  const table = (data, baseline) => resultsToTable(data.all_tests, tableTitleHTML(title),
    '(default settings)', data.platform === 'Desktop', testMyBrowser, extensions, baseline);
  let previousCounts;
  if (process.env.PAGES_REPORT && process.env.PREVIOUS_REPORT && !extensions) {
    const previous = readDesktopResults(process.env.PREVIOUS_REPORT);
    previousCounts = table(aggregateRepeatedTrials(previous)).byBrowser;
  }
  const { headers, body } = table(results, previousCounts);
  const comparison = previousCounts
    ? `<div>(±n) Change since <a href="https://github.com/RealAnthony0001/moreprivacytests/actions/runs/${escapeHtml(process.env.PREVIOUS_RUN)}">previous run</a></div>`
    : '';
  const estimated = results.all_tests.some(test => releaseDate(test).includes('≈'))
    ? '<div>≈ Estimated date</div>'
    : '';
  const notes = [
    comparison && 'Changes compare the same browser channel, and counts can change with test coverage.',
    estimated && 'Estimated release dates come from the installer’s Last-Modified header.'
  ].filter(Boolean).join(' ');
  const issueNumberPath = path.join(__dirname, 'issue-number');
  const issueNumberExists = fs.existsSync(issueNumberPath);
  const issueNumber = issueNumberExists ? fs.readFileSync(issueNumberPath).toString().trim() : undefined;
  const runText = process.env.GITHUB_RUN_NUMBER
    ? `Run ${process.env.GITHUB_RUN_NUMBER}`
    : issueNumber ? `No. ${issueNumber}` : '';
  const missing = Object.keys(macOSdefaultBrowserSettings)
    .filter(browser => !results.all_tests.some(trial => trial.browser === browser));
  const coverage = process.env.PAGES_REPORT && missing.length
    ? `<p role="status">No completed trials for ${missing.join(', ')}. See Test runs for details.</p>`
    : '';
  console.log(results.platform);
  return `
    <div class="banner" id="issueBanner">
      <div>Open-source tests of web browser privacy</div>
      <div>${runText ? `${runText} · ` : ''}Updated ${results.timeStarted ? dateString(results.timeStarted) : '??'}</div>
    </div>
    ${coverage}
    <div class="banner" id="legend">
      <div><img class="marker good" alt="" src=""> Passed</div>
      <div><img class="marker bad" alt="" src=""> Failed</div>
      <div><img class="marker na" alt="" src=""> No such feature</div>
      ${body.some(row => Array.isArray(row) && row.some(cell => String(cell).includes('dataPoint test-failed')))
        ? '<div><img class="marker test-failed" alt="" src=""> Test could not run</div>'
        : ''}
      ${estimated}
      ${comparison}
      <div id="instructions">Select any result for details</div>
    </div>` +
    htmlTable({
      headers,
      body,
      className: 'comparison-table'
    }) +
    `<p class="footer">${process.env.PAGES_REPORT ? 'Report dated' : 'Tests ran at'} ${results.timeStarted ? results.timeStarted.replace('T', ' ').replace(/\.[0-9]{0,3}Z/, ' UTC') : '??'}.
         Source version: <a href="https://github.com/RealAnthony0001/moreprivacytests/tree/${results.git}"
    >${results.git.slice(0, 8)}</a>.
    Raw data in <a href="${jsonFilename}">JSON</a>. Independent results based on <a href="https://github.com/privacytests/privacytests">PrivacyTests</a>.
    ${notes}
    </p>` + `<script type="module">${tooltipScript}</script>`;
};

const contentPage = ({ results, title, basename, canonicalUrl, previewImageUrl, tableTitle, testMyBrowser, extensions }) =>
  cleanHtml(
    template.htmlPage({
      title,
      date: new Date(results.timeStarted),
      previewImageUrl,
      canonicalUrl,
      cssFiles: [
        path.join(__dirname, '/../assets/css/template.css'),
        path.join(__dirname, '../assets/css/table.css')
      ],
      content: content(results, basename, tableTitle, testMyBrowser, extensions)
    }));

// Reads in a file and parses it to a JSON object.
const readDesktopResults = file => {
  const results = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Saved reports can include browsers that are no longer compared.
  results.all_tests = results.all_tests?.filter(test => Object.hasOwn(macOSdefaultBrowserSettings, test.browser));
  for (const test of results.all_tests || []) {
    if (!test.channel && test.nightly === true) test.channel = test.browser === 'safari' ? 'dev' : 'nightly';
  }
  if (results.platform !== 'Desktop' || !results.all_tests?.length ||
      results.all_tests.some(test => test.incognito || test.tor ||
        !buildsFor(test.browser).some(build => build.channel === test.channel))) {
    throw new Error(`Expected normal-window desktop results in ${file}`);
  }
  return results;
};

// Returns the path to the latest results file in
// the given directory.
const latestResultsFile = (dir) => {
  const files = fs.readdirSync(dir, { withFileTypes: true });
  const stem = files
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort()
    .pop();
  const todayPath = dir + '/' + stem;
  console.log(todayPath);
  const todayFiles = fs.readdirSync(todayPath);
  const latestFile = todayFiles.filter(d => d.endsWith('.json')).sort().pop();
  return todayPath + '/' + latestFile;
};

// List of results keys that should be collected in an array
const resultsKeys = [
  'passed', 'testFailed',
  'readSameFirstParty', 'readDifferentFirstParty',
  'readSameSession', 'readDifferentSession',
  'actual_value', 'desired_value', 'value', 'randomized', 'settings',
  'IsTorExit', 'cloudflareDoH', 'nextDoH', 'result',
  'unsupported', 'upgraded', 'cookieFound', 'leak detected',
  'prompted'
];

// Value-based device fingerprint probes:
// - A modal permission prompt is not a usable fingerprint → pass.
// - Need ≥2 runners/devices; otherwise omit the probe (UI shows NA).
// - If at least two runners farbled across first parties (randomized), pass
//   (one collision is common when the farbling set is tiny, e.g. {4,8}).
// - Otherwise pass iff the (stable per-site) value matches across SKUs.
// Legacy rows (e.g. fonts) already have `passed` and no `value`.
const scoreDeviceFingerprintingConsistency = (results) => {
  for (const test of results.all_tests || []) {
    const category = test.testResults?.device_fingerprinting;
    if (!category) {
      continue;
    }
    for (const [name, result] of Object.entries(category)) {
      if (!('value' in result)) {
        continue;
      }
      // A modal permission prompt is not a usable fingerprint.
      if ([].concat(result.prompted ?? false).some(Boolean)) {
        result.passed = true;
        continue;
      }
      // Missing `randomized` (legacy rows) → treat as false.
      // After aggregateRepeatedTrials, randomized is one flag per runner.
      const randomizedFlags = [].concat(result.randomized ?? false);
      if (randomizedFlags.length < 2) {
        delete category[name];
        continue;
      }
      const randomizedRunnerCount = randomizedFlags.filter(Boolean).length;
      if (randomizedRunnerCount >= 2) {
        result.passed = true;
        continue;
      }
      // After aggregateRepeatedTrials, value is an array; a lone trial stays scalar.
      const values = [].concat(result.value);
      result.passed = values.every(v => v === values[0]);
    }
  }
  return results;
};

// Trials with the same key tested the same browser build and configuration.
const trialKey = (test) =>
  JSON.stringify([resultsToDescription(test), displayVersion(test)]);

// Finds any repeated trials of tests and aggregate the results
// for a simpler rendering.
const aggregateRepeatedTrials = (results) => {
  const aggregatedResults = new Map();
  for (const test of results.all_tests) {
    if (test && test.testResults) {
      const key = trialKey(test);
      // console.log(key);
      if (aggregatedResults.has(key)) {
        const existing = aggregatedResults.get(key);
        if (!existing.buildDate || test.buildDate?.source === 'publisher') existing.buildDate = test.buildDate;
        existing.baseVersion ??= test.baseVersion;
        const testResultsForRound = existing.testResults;
        if (testResultsForRound) {
          for (const subcategory of ['supercookies', 'session_1p', 'session_3p', 'device_fingerprinting',
            'settings_fingerprinting', 'https', 'misc', 'navigation',
            'query', 'trackers', 'tracker_cookies', 'dns']) {
            // Some rounds omit optional probes (e.g. Screen width/height when
            // display A/B wasn't available). Keep measurements from rounds that
            // ran them; don't require every round to share the same key set.
            if (!testResultsForRound[subcategory]) {
              testResultsForRound[subcategory] = {};
            }
            const someTests = testResultsForRound[subcategory];
            const roundTests = test.testResults[subcategory] || {};
            for (const testName in roundTests) {
              if (!someTests[testName]) {
                someTests[testName] = deepCopy(roundTests[testName]);
                continue;
              }
              for (const value in roundTests[testName]) {
                if (resultsKeys.includes(value)) {
                  if (!Array.isArray(someTests[testName][value])) {
                    someTests[testName][value] = [someTests[testName][value]];
                  }
                  someTests[testName][value].push(roundTests[testName][value]);
                }
              }
            }
          }
        }
      } else {
        aggregatedResults.set(key, deepCopy(test));
      }
    }
  }
  const resultsCopy = deepCopy(results);
  resultsCopy.all_tests = [...aggregatedResults.values()];
  return scoreDeviceFingerprintingConsistency(resultsCopy);
};

const getMergedResults = (dataFiles) => {
  const resultItems = dataFiles.map(readDesktopResults);
  const finalResults = resultItems[0];
  for (const resultItem of resultItems.slice(1)) {
    finalResults.all_tests = finalResults.all_tests.concat(resultItem.all_tests);
  }
  return finalResults;
};

const createTitle = ({ timeStarted }) =>
  `Desktop browser privacy tests · ${new Date(timeStarted).getFullYear()}`;

const renderPage = async ({ dataFiles, aggregate }) => {
  const resultsFilesJSON = (dataFiles && dataFiles.length > 0) ? dataFiles : [latestResultsFile('../results')];
  console.log(resultsFilesJSON);
  const resultsFileHTMLLatest = '../results/latest.html';
  const resultsFileHTML = resultsFilesJSON[0].replace(/\.json$/, '.html');
  const resultsFilePreviewImage = resultsFileHTML.replace('.html', '-preview.png');
  const resultsFileCanonicalUrl = resultsFileHTML.replace('.html', '');
  //  fs.copyFile(resultsFile, "../results/" + path.basename(resultsFile), fs.constants.COPYFILE_EXCL);
  console.log(`Reading from raw results files: ${resultsFilesJSON}`);
  const results = getMergedResults(resultsFilesJSON);
  await preloadExtensionDisplay(results.all_tests);
  const processedResults = aggregate ? aggregateRepeatedTrials(results) : results;
  //  console.log(results.all_tests[0]);
  //  console.log(JSON.stringify(results));
  const basename = path.basename(resultsFilesJSON[0]);
  const extensions = basename.startsWith('extensions') ||
    results.all_tests.some(t => t.extension);
  const tableTitle = extensions ? 'Browser extensions' : 'Desktop Browsers';
  const content = await contentPage({
    title: createTitle(processedResults),
    tableTitle,
    extensions,
    basename,
    results: processedResults,
    canonicalUrl: path.basename(resultsFileCanonicalUrl),
    previewImageUrl: path.basename(resultsFilePreviewImage)
  });
  const htmlvalidate = new HtmlValidate();
  const report = await htmlvalidate.validateString(content, {
    rules: {
      'attribute-allowed-values': 'off',
      'wcag/h63': 'off',
      'element-permitted-content': 'off'
    }
  });
  if (!report.valid) {
    console.log(report.results[0].messages);
    throw new Error('HTML validation failed.');
  }
  fs.mkdirSync(path.dirname(resultsFileHTMLLatest), { recursive: true });
  fs.writeFileSync(resultsFileHTMLLatest, content);
  console.log(`Wrote out ${fileUrl(resultsFileHTMLLatest)}`);
  fs.mkdirSync(path.dirname(resultsFileHTML), { recursive: true });
  fs.copyFileSync(resultsFileHTMLLatest, resultsFileHTML);
  console.log(`Wrote out ${fileUrl(resultsFileHTML)}`);
  return { resultsFileHTML, resultsFilePreviewImage };
};

const render = async ({ dataFiles, live, aggregate }) => {
  const { resultsFileHTML, resultsFilePreviewImage } = await renderPage({ dataFiles, aggregate });
  // Skip opening results and preview generation in CI / web-dev-server mode.
  if (!live && !process.env.CI) {
    open(fileUrl(resultsFileHTML));
    const createPreviewImage = (await import('./preview.mjs')).createPreviewImage;
    await createPreviewImage(resultsFileHTML, resultsFilePreviewImage);
  }
};

const main = async () => {
  const { _: dataFiles, live, aggregate } = minimist(process.argv.slice(2),
    { default: { aggregate: true } });
  await render({ dataFiles, live, aggregate: (aggregate === true) });
};

if (require.main === module) {
  main();
}

module.exports = { releaseDate, baseBrowser, aggregateRepeatedTrials, render, contentPage, readDesktopResults };
