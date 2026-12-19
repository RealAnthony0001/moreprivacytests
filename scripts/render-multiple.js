// Merge per-browser result JSON files from a directory and render summary pages.
// node render-multiple --dir=../artifacts --out-dir=..

const fs = require('fs');
const path = require('node:path');
const minimist = require('minimist');
const { groupBy, maxBy } = require('lodash');
const { render } = require('./render');

const { macOSdefaultBrowserSettings } = require('./desktop-constants');
const PAGE_NAMES = ['nightly'];

const walkJsonFiles = (dir) => {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsonFiles(fullPath));
    } else if (entry.name.endsWith('.json')) {
      results.push(fullPath);
    }
  }
  return results;
};

const pageFromBasename = basename => {
  const match = /^([a-z]+)-nightly-\d+$/.exec(basename);
  return match && Object.hasOwn(macOSdefaultBrowserSettings, match[1]) ? 'nightly' : null;
};

const bucketFiles = (jsonFiles) => {
  const buckets = Object.fromEntries(PAGE_NAMES.map(name => [name, []]));
  for (const filePath of jsonFiles) {
    const page = pageFromBasename(path.basename(filePath, '.json'));
    if (page) {
      buckets[page].push(filePath);
    }
  }
  return buckets;
};

const mergeResultsFiles = (files) => {
  const items = files.map(filePath => JSON.parse(fs.readFileSync(filePath, 'utf8')));
  const merged = items[0];
  for (const item of items.slice(1)) {
    merged.all_tests = merged.all_tests.concat(item.all_tests);
  }
  return merged;
};

// Per browser, keep only the most common reportedVersion (drops mid-run updates).
// Safari is skipped: OS×arch runners often ship different patch builds (e.g. 26.6 vs
// 26.6.2), and we still want all of them for cross-SKU / platformVersion checks.
const removeMinorityVersions = (files) => {
  const parsed = files.map(filePath => {
    const test = JSON.parse(fs.readFileSync(filePath, 'utf8')).all_tests[0];
    return {
      filePath,
      browser: test.browser,
      key: [
        test.browser,
        test.extension || ''
      ].filter(Boolean).join('-'),
      version: test.reportedVersion
    };
  });
  return Object.values(groupBy(parsed, 'key')).flatMap(entries => {
    if (entries[0].browser === 'safari') {
      return entries.map(e => e.filePath);
    }
    const byVersion = groupBy(entries, 'version');
    const best = maxBy(Object.keys(byVersion), v => byVersion[v].length);
    if (Object.keys(byVersion).length > 1) {
      console.log(`removeMinorityVersions ${entries[0].key}: keeping ${byVersion[best].length}× ${best}`);
    }
    return byVersion[best].map(e => e.filePath);
  });
};

const renderPageFromFiles = async ({ name, files, outDir, aggregate }) => {
  if (files.length === 0) {
    throw new Error(`No JSON files found for ${name}`);
  }
  console.log(`Rendering ${name} from ${files.length} file(s)`);
  const outJson = path.join(outDir, `${name}.json`);
  fs.writeFileSync(outJson, JSON.stringify(mergeResultsFiles(files)));
  await render({ dataFiles: [outJson], aggregate });
};

const main = async () => {
  const { dir, 'out-dir': outDir, aggregate, pages } = minimist(process.argv.slice(2), {
    default: { 'out-dir': '..', aggregate: true },
    string: ['dir', 'out-dir', 'pages']
  });
  if (!dir) {
    throw new Error('Required: --dir=path/to/artifacts');
  }
  // Extensions workflow: every result file goes on one comparison page.
  if (pages === 'extensions') {
    await renderPageFromFiles({
      name: 'extensions',
      files: removeMinorityVersions(walkJsonFiles(dir)),
      outDir,
      aggregate: aggregate === true
    });
    return;
  }
  const buckets = bucketFiles(walkJsonFiles(dir));
  for (const name of PAGE_NAMES) {
    if (buckets[name].length === 0) {
      console.log(`Skipping ${name}: no result files`);
      continue;
    }
    await renderPageFromFiles({
      name,
      files: removeMinorityVersions(buckets[name]),
      outDir,
      aggregate: aggregate === true
    });
  }
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { bucketFiles, pageFromBasename, walkJsonFiles, removeMinorityVersions, PAGE_NAMES };
