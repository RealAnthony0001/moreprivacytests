const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseBrowserKey } = require('./utils');
const { DEFAULT_BROWSERS } = require('./run-batch');
const { bucketFiles, removeMinorityVersions } = require('./render-multiple');
const { DesktopBrowser } = require('./desktop');

test('only the five desktop nightlies are selected', () => {
  const names = ['ardia', 'brave', 'firefox', 'helium', 'safari'];
  assert.deepEqual(DEFAULT_BROWSERS, names.map(name => name + '-nightly'));
  for (const browser of names) {
    for (const key of [browser, browser + '-nightly']) {
      assert.deepEqual(parseBrowserKey(key), { browser, nightly: true });
    }
    const app = new DesktopBrowser({ browser });
    assert.match(app._appPath, /(Nightly|Technology Preview)\.app$/);
  }
  assert.throws(() => parseBrowserKey('chrome-nightly'));
  const nightly = DEFAULT_BROWSERS.map(key => key + '-1.json');
  assert.deepEqual(bucketFiles([...nightly, 'brave-1.json', 'brave-nightly-private-2.json',
    'ios-safari-nightly-1.json', 'chrome-nightly-1.json']), { nightly });
});

test('reject unsupported data before merging, even with a valid filename', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-results-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const files = [1, 2].map(n => path.join(dir, 'firefox-nightly-' + n + '.json'));
  const trial = { browser: 'firefox', nightly: true, reportedVersion: '1' };
  const write = (file, platform, extra) =>
    fs.writeFileSync(file, JSON.stringify({ platform, all_tests: [{ ...trial, ...extra }] }));
  for (const file of files) write(file, 'Desktop');
  assert.deepEqual(removeMinorityVersions(files), files);
  for (const [platform, extra] of [['Android', {}], ['iOS', {}], ['Desktop', { incognito: true }],
    ['Desktop', { tor: true }], ['Desktop', { nightly: false }], ['Desktop', { browser: 'chrome' }]]) {
    write(files[1], platform, extra);
    assert.throws(() => removeMinorityVersions(files), /Expected normal-window/);
  }
});
