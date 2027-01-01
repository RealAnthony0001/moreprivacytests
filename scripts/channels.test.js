const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseBrowserKey, assertSupportedHost } = require('./utils');
const { DEFAULT_BROWSERS } = require('./run-batch');
const { bucketFiles, removeMinorityVersions } = require('./render-multiple');
const { DesktopBrowser } = require('./desktop');
const { testRevision } = require('./desktop-constants');
const { installBrowser, releaseUrl, ladybirdDownload } = require('./desktop-install');

const temporaryDirectory = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
};

const addApp = (dir, name) => {
  const contents = path.join(dir, name + '.app', 'Contents');
  fs.mkdirSync(contents, { recursive: true });
  fs.writeFileSync(path.join(contents, 'Info.plist'), '');
};

test('only the seven desktop browsers are selected', () => {
  assert.deepEqual(DEFAULT_BROWSERS, ['ardia', 'brave', 'chromium', 'firefox', 'helium', 'ladybird', 'safari']);
  assert.throws(() => parseBrowserKey('chrome-nightly'));
  const desktop = DEFAULT_BROWSERS.map(key => key + '-1.json');
  assert.deepEqual(bucketFiles([...desktop, 'brave-private-2.json',
    'ios-safari-nightly-1.json', 'chrome-nightly-1.json']), { desktop });
});

test('Ladybird selects the newest compatible disk image', () => {
  const releases = [1, 3, 2].map(day => ({
    published: `2026-12-0${day}`,
    downloads: [
      { name: `${day}.dmg`, platform: 'macOS', architecture: 'arm64' },
      { name: `${day + 3}-intel.dmg`, platform: 'macOS', architecture: 'x64' }
    ]
  }));
  assert.equal(ladybirdDownload({ releases }).name, '3.dmg');
  const intelOnly = releases.map(release => ({ ...release, downloads: release.downloads.slice(1) }));
  assert.throws(() => ladybirdDownload({ releases: intelOnly }), /No Ladybird/);
});

test('install and launch use the same channel order', async t => {
  const order = ['nightly', 'dev', 'beta', 'release'];
  for (const channel of order) {
    const dir = temporaryDirectory(t);
    const attempts = [];
    const install = async (browser, build) => {
      attempts.push(build.channel);
      if (build.channel !== channel) throw new Error('Unavailable');
      addApp(dir, build.name);
    };
    const selected = await installBrowser('firefox', install, dir);
    assert.deepEqual(attempts, order.slice(0, order.indexOf(channel) + 1));
    assert.equal(selected.channel, channel);
    addApp(dir, 'Firefox');
    const app = new DesktopBrowser({ browser: 'firefox', appDir: dir });
    assert.equal(app.channel, channel);
    assert.ok(app._profilePath.includes(channel));
  }
});

test('select only Apple Silicon GitHub downloads', () => {
  for (const [browser, names] of [
    ['helium', ['helium_1_x86_64-macos.dmg', 'helium_1_arm64-macos.dmg']],
    ['ardia', ['Ardia-1-x86_64.dmg', 'Ardia-1.dmg']]
  ]) {
    const assets = names.map(name => ({ name, browser_download_url: name }));
    assert.equal(releaseUrl(browser, { tag_name: 'v1', assets }), names[1]);
    assert.throws(() => releaseUrl(browser, { tag_name: 'v1', assets: assets.slice(0, 1) }), /No arm64/);
  }
});

test('the base Chromium version comes from the framework', t => {
  const { baseBrowser } = require('./render');
  const appDir = temporaryDirectory(t);
  const install = (name, framework, version, binary) => {
    addApp(appDir, name);
    const versions = path.join(appDir, `${name}.app/Contents/Frameworks/${framework}.framework/Versions`);
    fs.mkdirSync(path.join(versions, version), { recursive: true });
    fs.writeFileSync(path.join(versions, version, framework), binary);
    fs.symlinkSync(version, path.join(versions, 'Current'));
  };
  const base = browser => new DesktopBrowser({ browser, appDir }).baseVersion();
  install('Helium', 'Helium Framework', '159.0.8154.112', '');
  assert.equal(base('helium'), '159.0.8154.112');
  const brave = ' 160.1.104.14 Chrome/160.0.8195.60 160.0.8195.60 ';
  install('Brave Browser', 'Brave Browser Framework', '160.1.104.14', brave);
  assert.equal(base('brave'), '160.0.8195.60');
  install('Brave Browser Nightly', 'Brave Browser Nightly Framework', '160.1.104.14', brave + '160.0.8195.61');
  assert.equal(base('brave'), null);
  addApp(appDir, 'Firefox');
  assert.equal(base('firefox'), undefined);
  assert.equal(baseBrowser({ browser: 'helium', baseVersion: '159.0.8154.112' }), 'Chromium 159.0.8154.112');
  assert.equal(baseBrowser({ browser: 'brave', baseVersion: null }), 'Chromium');
  assert.equal(baseBrowser({ browser: 'firefox' }), '');
});

test('require Apple Silicon and pin macOS 27 in Actions', () => {
  const host = (platform, arch, version) => ({ platform, arch, ci: true, release: () => version });
  assert.doesNotThrow(() => assertSupportedHost(host('darwin', 'arm64', '27.2')));
  const newer = host('darwin', 'arm64', '28.4');
  assert.throws(() => assertSupportedHost(newer), /macOS 27/);
  assert.doesNotThrow(() => assertSupportedHost({ ...newer, ci: false }));
  assert.throws(() => assertSupportedHost({ ...newer, ci: false, arch: 'x64' }), /Apple Silicon/);
  for (const [args, error] of [
    [host('darwin', 'x64', '27.2'), /Apple Silicon/],
    [host('linux', 'arm64', '27.2'), /Apple Silicon/],
    [host('win32', 'x64', '27.2'), /Apple Silicon/],
    [host('darwin', 'arm64', '26.2'), /macOS 27/],
    [host('darwin', 'arm64', '15.7'), /macOS 27, not macOS 15.7/]
  ]) {
    assert.throws(() => assertSupportedHost(args), error);
  }
});

test('prefer local Helium nightly and Safari Technology Preview when present', t => {
  const appDir = temporaryDirectory(t);
  for (const [browser, name, channel] of [
    ['helium', 'Helium', 'beta'], ['helium', 'Helium Dev', 'dev'], ['helium', 'Helium Nightly', 'nightly'],
    ['safari', 'Safari', 'release'], ['safari', 'Safari Technology Preview', 'dev']
  ]) {
    addApp(appDir, name);
    assert.equal(new DesktopBrowser({ browser, appDir }).channel, channel);
  }
});

test('keep different channels separate and reject unsupported results', t => {
  const dir = temporaryDirectory(t);
  const files = [1, 2].map(n => path.join(dir, 'firefox-' + n + '.json'));
  const trial = { browser: 'firefox', channel: 'nightly', reportedVersion: '1' };
  const write = (file, platform, extra) =>
    fs.writeFileSync(file, JSON.stringify({ platform, all_tests: [{ ...trial, ...extra }] }));
  write(files[0], 'Desktop');
  write(files[1], 'Desktop', { channel: 'beta', reportedVersion: '2' });
  assert.deepEqual(removeMinorityVersions(files), files);
  for (const [platform, extra] of [['Android', {}], ['iOS', {}], ['Desktop', { incognito: true }],
    ['Desktop', { tor: true }], ['Desktop', { channel: 'other' }], ['Desktop', { browser: 'chrome' }]]) {
    write(files[1], platform, extra);
    assert.throws(() => removeMinorityVersions(files), /Expected normal-window/);
  }
});

test('saved rows of removed browsers are ignored', t => {
  const { readDesktopResults } = require('./render');
  const file = path.join(temporaryDirectory(t), 'desktop.json');
  const row = browser => ({ browser, channel: 'release', reportedVersion: '1' });
  const read = (...browsers) => {
    fs.writeFileSync(file, JSON.stringify({ platform: 'Desktop', all_tests: browsers.map(row) }));
    return readDesktopResults(file).all_tests.map(test => test.browser);
  };
  assert.deepEqual(read('removed', 'firefox', 'removed'), ['firefox']);
  assert.throws(() => read('removed'), /Expected normal-window/);
});

for (const [name, probe] of [
  ['screen', require('./screen-fingerprint-test').probeScreenSize],
  ['settings', require('./settings-fingerprint-test').probeSettings]
]) {
  for (const failure of [
    Object.assign(new Error('timeout'), { code: 'EVENT_TIMEOUT' }),
    Object.assign(new Error('abnormal closure'), { websocketCloseCode: 1006 })
  ]) {
    test(`${name} ${failure.message} retries all domains once with a fresh session`, async () => {
      const calls = [];
      const session = {
        browser: {
          launch: clean => calls.push(clean),
          kill: () => calls.push('kill')
        }
      };
      const reset = () => calls.push('reset');
      const config = { screenSize: { width: 960, height: 540 } };
      let pages = 0;
      const results = await probe(session, config, async (_, url, ms) => {
        assert.equal(ms, 30000);
        if (++pages === 2) throw failure;
        return { width: { value: pages === 1 ? 1024 : 960 } };
      }, reset);
      assert.equal(pages, 5);
      assert.equal(results.width.value, 960);
      assert.deepEqual(calls, [true, 'kill', 'reset', true, 'kill']);
      calls.length = 0;
      await assert.rejects(probe(session, config, async () => { throw failure; }, reset), failure);
      assert.deepEqual(calls, [true, 'kill', 'reset', true, 'kill']);
    });
  }
}

test('Safari shutdown tracks only the main browser executable', t => {
  const appDir = temporaryDirectory(t);
  for (const name of ['Safari', 'Safari Technology Preview']) {
    const bundle = path.join(appDir, name + '.app');
    addApp(appDir, name);
    const pattern = new RegExp(new DesktopBrowser({ browser: 'safari', appDir })._processName);
    const contents = bundle + '/Contents';
    assert.match(contents + '/MacOS/' + name, pattern);
    assert.match(contents + '/MacOS/' + name + ' -ApplePersistenceIgnoreState YES', pattern);
    assert.doesNotMatch(contents + '/MacOS/SafariSyncService', pattern);
    assert.doesNotMatch(contents + '/PlugIns/CacheDeleteExtension.appex/Contents/MacOS/CacheDeleteExtension', pattern);
  }
});

test('a quit request that never returns is timed out and force-killed', async t => {
  const appDir = temporaryDirectory(t);
  addApp(appDir, 'Safari');
  const browser = new DesktopBrowser({ browser: 'safari', appDir });
  let forced = 0;
  browser._forceKill = async () => { forced++; };
  browser._logRunningProcesses = async () => [];
  await browser.kill(false, async (command, { timeout, killSignal }) => {
    assert.match(command, /^osascript/);
    assert.ok(timeout > 0 && timeout <= 60000);
    assert.equal(killSignal, 'SIGKILL');
    throw Object.assign(new Error('Command failed'), { killed: true, stderr: '' });
  });
  assert.equal(forced, 1);
});

test('cookie read timeout repeats both pages once in a new session', async () => {
  const { runCookiePages } = require('./tracking-cookie-test');
  const calls = [];
  const session = {
    browser: {
      kill: () => calls.push('kill'),
      launch: clean => calls.push(clean)
    }
  };
  const reset = () => calls.push('reset');
  const timeout = Object.assign(new Error('timeout'), { code: 'EVENT_TIMEOUT' });
  const urls = ['write', 'read'];
  await runCookiePages(session, urls, async (_, url, ms) => {
    assert.equal(ms, 45000);
    calls.push(url);
    if (calls.length === 2) throw timeout;
  }, reset);
  assert.deepEqual(calls, ['write', 'read', 'kill', 'reset', false, 'write', 'read']);
  calls.length = 0;
  await assert.rejects(runCookiePages(session, urls, async () => { throw timeout; }, reset), timeout);
  assert.deepEqual(calls, ['kill', 'reset', false]);
  calls.length = 0;
  await assert.rejects(runCookiePages(session, urls, async () => { throw Error('other'); }, reset), /other/);
  assert.deepEqual(calls, []);
});

test('cross-session tests repeat once from the start in a new session', async () => {
  const { runSessionProbe } = require('./session-test');
  const calls = [];
  const session = { browser: { kill: () => calls.push('kill'), launch: clean => calls.push(clean) } };
  const reset = () => calls.push('reset');
  const timeout = Object.assign(new Error('timeout'), { code: 'EVENT_TIMEOUT' });
  let runs = 0;
  assert.equal(await runSessionProbe(session, async () => {
    if (++runs === 1) throw timeout;
    return 'complete';
  }, reset), 'complete');
  assert.deepEqual(calls, ['kill', 'reset', false]);
  calls.length = 0;
  await assert.rejects(runSessionProbe(session, async () => { throw timeout; }, reset), timeout);
  assert.deepEqual(calls, ['kill', 'reset', false]);
  calls.length = 0;
  await assert.rejects(runSessionProbe(session, async () => { throw new Error('other'); }, reset), /other/);
  assert.deepEqual(calls, []);
});

test('dead tracker links never count as blocked', async () => {
  const { deadLink, markDeadTrackers } = require('./tracker-links');
  const replies = (...statuses) => async () => {
    const status = statuses.shift();
    if (!status) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    return { status };
  };
  assert.equal(await deadLink('x', replies(404, 404, 404), 0), 'link returns 404');
  assert.equal(await deadLink('x', replies(), 0), 'link cannot be reached (ENOTFOUND)');
  assert.equal(await deadLink('x', replies(undefined, 404, 200), 0), undefined);
  assert.equal(await deadLink('x', replies(403), 0), undefined);
  const row = (url, passed) => ({ url, description: 'd', passed });
  const trackers = { dead: row('dead', true), live: row('live', true), loaded: row('loaded', false) };
  const checked = [];
  const marked = await markDeadTrackers(trackers, async url => {
    checked.push(url);
    return url === 'dead' ? 'link returns 404' : undefined;
  });
  assert.deepEqual(checked, ['dead', 'live']);
  assert.deepEqual(marked, { ...trackers, dead: { url: 'dead', description: 'd', testFailed: true, result: 'link returns 404' } });
});

test('neighboring runner addresses do not count as a hidden IP address', () => {
  const { sameNetwork } = require('./ip-address');
  for (const [a, b, same] of [
    ['13.105.117.94', '13.105.117.95', true],
    ['13.105.117.94', '::ffff:13.105.117.94', true],
    ['13.105.117.94', '13.105.118.94', false],
    ['13.105.117.94', '185.220.101.4', false],
    ['13.105.117.94', '2001:db8::1', false],
    ['2001:db8::1', '2001:db8::1', true]
  ]) assert.equal(sameNetwork(a, b), same, `${a} ${b}`);
});

test('extra tracking parameters are scored from the page load that carried them', async () => {
  const { extraParameters, runExtraQueryTests } = require('./query-parameter-test');
  const opened = [];
  const run = (removed, control, mainRemoved = false) => {
    let target;
    const browser = {
      openUrl: async url => {
        const page = await (await fetch(url)).text();
        target = new URL(JSON.parse(page.match(/location\.href = (".*?");/)[1]));
        opened.push(target.searchParams.get('sessionId'));
        for (const name of removed) target.searchParams.delete(name);
      }
    };
    const read = async () => ({ ...Object.fromEntries(target.searchParams), ...control });
    return runExtraQueryTests({ browser, websocket: { _sessionId: 's1' } }, { gclid: { passed: mainRemoved } }, { read, polls: 2, pollMs: 0 });
  };
  const results = await run(['gbraid']);
  assert.deepEqual(Object.keys(results), Object.keys(extraParameters));
  assert.equal(results.gbraid.passed, true);
  assert.equal(results.wbraid.passed, false);
  assert.ok(results.wbraid.value);
  assert.deepEqual(opened.splice(0), ['s1']);
  const stale = await run([], { controlParam: 'controlValue' });
  assert.ok(Object.values(stale).every(row => row.testFailed && row.passed === undefined));
  assert.equal(opened.splice(0).length, 2);
  const inactive = await run([], {}, true);
  assert.ok(Object.values(inactive).every(row => row.testFailed && /main test/.test(row.result)));
  assert.equal(opened.length, 2);
  assert.equal((await run(['gclid', 'gbraid'], {}, true)).gbraid.passed, true);
});

test('a test missing from one browser still has a row', async () => {
  const { contentPage } = require('./render');
  const row = (browser, query) => ({ browser, channel: 'nightly', reportedVersion: '1', testResults: { query } });
  const render = query => contentPage({
    results: {
      platform: 'Desktop',
      git: 'abcdef12',
      timeStarted: '2027-01-01T00:00:00Z',
      all_tests: [row('brave', query), row('firefox', { gclid: { passed: false }, gbraid: { passed: false, description: 'd' } })]
    },
    title: 't',
    basename: 'desktop',
    tableTitle: 't'
  });
  const page = await render({ gclid: { passed: true } });
  assert.match(page, /<div>gbraid<\/div>/);
  assert.match(page, /No data for this browser/);
  assert.doesNotMatch(page, /Test could not run/);
  assert.match(await render({ gclid: { testFailed: true } }), /Test could not run/);
});

test('local settings pages report from both hosts and never fail the run', async () => {
  const { runLocalSettingsPages } = require('./local-settings-test');
  const { mergeSettingsFingerprintResults } = require('./settings-fingerprint-test');
  const hosts = [];
  const browser = {
    openUrl: async url => {
      const { origin, hostname } = new URL(url);
      hosts.push(hostname);
      assert.match(await (await fetch(url)).text(), /settings\.js/);
      assert.match(await (await fetch(origin + '/settings.js')).text(), /Primary language/);
      const header = await fetch(origin + '/accept-language', { headers: { 'Accept-Language': 'fr,en;q=0.5' } });
      const value = await header.text();
      await fetch(origin + '/results', { method: 'POST', body: JSON.stringify({ language: { value } }) });
    }
  };
  assert.deepEqual(await runLocalSettingsPages({ browser }), Array(2).fill({ language: { value: 'fr,en;q=0.5' } }));
  assert.deepEqual(hosts, ['localhost', '127.0.0.1']);
  assert.deepEqual(await runLocalSettingsPages({ browser: { openUrl: async () => {} } }, 20), []);
  const setting = (id, language) => ({ config: { languages: [id, id] }, results: language ? { 'Primary language': { value: language } } : {} });
  const passed = (...settings) => mergeSettingsFingerprintResults(settings)['Primary language']?.passed;
  assert.equal(passed(setting('en', 'en'), setting('fr', 'fr')), false);
  assert.equal(passed(setting('en', 'en'), setting('fr', 'en')), true);
  assert.equal(passed(setting('en', 'en'), setting('fr')), undefined);
});

test('build dates prefer publication over final installer modification and preserve trial grouping', () => {
  const { buildDate } = require('./build-date');
  const { releaseDate, aggregateRepeatedTrials } = require('./render');
  const redirect = 'HTTP/2 302\r\nLast-Modified: Tue, 01 Dec 2026 10:00:00 GMT\r\n\r\n';
  const headers = redirect + 'HTTP/2 200\r\nlast-modified: Wed, 02 Dec 2026 10:00:00 GMT\r\n\r\n';
  assert.equal(buildDate(null, redirect + 'HTTP/2 200\r\n\r\n'), undefined);
  const trial = { browser: 'firefox', channel: 'nightly', reportedVersion: '123', testResults: {} };
  assert.equal(releaseDate(trial), '');
  const estimate = { ...trial, buildDate: buildDate(null, headers) };
  assert.match(releaseDate(estimate), /≈.*Estimated .*<time [^>]+>2026-12-02/);
  const exact = { ...trial, buildDate: buildDate('2026-12-03T02:00:00Z', headers) };
  const merged = aggregateRepeatedTrials({ all_tests: [trial, estimate, exact] });
  assert.equal(merged.all_tests.length, 1);
  assert.match(releaseDate(merged.all_tests[0]), /title="Release date \(UTC\)">2026-12-03/);
});

test('device probes retry abnormal closure once and propagate other errors', async () => {
  const { runDeviceProbe } = require('./device-fingerprint-test');
  const closed = Object.assign(new Error('closed'), { websocketCloseCode: 1006 });
  let resets = 0;
  const reset = async () => { resets++; };
  const probe = async () => {
    if (!resets) throw closed;
    return 'complete';
  };
  assert.equal(await runDeviceProbe(probe, reset), 'complete');
  assert.equal(resets, 1);
  await assert.rejects(runDeviceProbe(async () => { throw closed; }, reset), closed);
  await assert.rejects(runDeviceProbe(async () => { throw new Error('other'); }, reset), /other/);
  assert.equal(resets, 2);
});

test('reuse preserves distinct trials only for a complete matching version and channel', () => {
  const { selectTrial } = require('./reuse-trial');
  const pair = [1, 2].map(id => ({
    browser: 'helium', channel: 'dev', runner: 'xcode-27', reportedVersion: '1.2', baseVersion: '159.0.8154.112', testRevision, testResults: { id }
  }));
  const select = (rows, trial = 1) => selectTrial({ all_tests: rows }, 'helium', 'dev', '1.2', trial);
  assert.deepEqual(select(pair).all_tests, [pair[0]]);
  assert.deepEqual(select(pair, 2).all_tests, [pair[1]]);
  assert.equal(select(pair.slice(1)), undefined);
  for (const change of [{ runner: 'macos-26' }, { browser: 'brave' }, { channel: 'release' }, { reportedVersion: '1.3' }, { baseVersion: undefined }, { testRevision: undefined }, { testRevision: testRevision - 1 }, { testResults: {} }]) {
    assert.equal(select([pair[0], { ...pair[1], ...change }]), undefined);
  }
});

test('only new versions and missing trials request a macOS runner', async () => {
  const { planTrials } = require('./plan-trials');
  const row = (browser, channel, reportedVersion, extra) =>
    ({ browser, channel, reportedVersion, baseVersion: null, runner: 'xcode-27', testRevision, testResults: { ok: true }, ...extra });
  const pair = (...args) => [row(...args), row(...args)];
  const report = {
    all_tests: [
      ...pair('ardia', 'nightly', '1-nightly.2'), ...pair('brave', 'nightly', '160.1.104.26'),
      ...pair('chromium', 'nightly', '162.0.8244.0'), ...pair('safari', 'dev', '259 (27.0)'), row('helium', 'beta', '2'),
      row('helium', 'beta', '2', { runner: 'macos-26' }),
      ...pair('firefox', 'nightly', '1'), ...pair('ladybird', 'release', '3')
    ]
  };
  const latest = {
    ardia: ['nightly', '1-nightly.2'],
    brave: ['nightly', '1.104.26'],
    chromium: ['nightly', '162.0.8244.0'],
    safari: ['dev', '259'],
    helium: ['beta', '2'],
    firefox: ['nightly', '2']
  };
  const lookup = async browser => {
    if (!latest[browser]) throw new Error('offline');
    const [channel, version] = latest[browser];
    return { channel, version };
  };
  const { include, reused } = await planTrials(report, lookup);
  assert.deepEqual(include.map(({ browser, trial }) => `${browser}-${trial}`),
    ['firefox-1', 'ladybird-1', 'firefox-2', 'helium-2', 'ladybird-2']);
  assert.deepEqual(reused.map(({ name }) => name),
    ['ardia-1.json', 'ardia-2.json', 'brave-1.json', 'brave-2.json', 'chromium-1.json', 'chromium-2.json', 'helium-1.json', 'safari-1.json', 'safari-2.json']);
  delete report.all_tests[0].baseVersion;
  assert.ok((await planTrials(report, lookup)).include.some(({ browser }) => browser === 'ardia'));
  assert.equal((await planTrials(undefined, lookup)).include.length, DEFAULT_BROWSERS.length * 2);
});

test('published versions are read from each source and never guessed', async () => {
  const { latestBuild } = require('./plan-trials');
  for (const [browser, page, version] of [
    ['ardia', '{"body":"Now 0.2.53-nightly.10: its notes"}', '0.2.53-nightly.10'],
    ['brave', '1.104.26\n', '1.104.26'],
    ['firefox', '{"FIREFOX_NIGHTLY": "164.0a1"}', '164.0a1'],
    ['safari', '<p class="a">Release</p>\n <p class="b">259</p>', '259'],
    ['helium', '{"tag_name":"0.23.4.1"}', '0.23.4.1']
  ]) {
    assert.equal((await latestBuild(browser, async () => page)).version, version);
    await assert.rejects(latestBuild(browser, async () => '{"tag_name":""}'), /No published version/);
  }
});

test('the Chromium version comes from the commit of its newest snapshot', async () => {
  const { latestBuild } = require('./plan-trials');
  const pages = {
    'Mac_Arm/LAST_CHANGE': '1782713',
    'Mac_Arm/1782713/REVISIONS': '{"got_revision":"d3a555d"}',
    'chromium/d3a555d/chrome/VERSION': 'MAJOR=162\nMINOR=0\nBUILD=8244\nPATCH=0\n'
  };
  const read = async url => pages[Object.keys(pages).find(suffix => url.endsWith(suffix))];
  assert.deepEqual(await latestBuild('chromium', read), { channel: 'nightly', version: '162.0.8244.0' });
  pages['chromium/d3a555d/chrome/VERSION'] = 'MAJOR=162\n';
  await assert.rejects(latestBuild('chromium', read), /No published version/);
  pages['Mac_Arm/LAST_CHANGE'] = '<html>';
  await assert.rejects(latestBuild('chromium', read), /Unexpected snapshot revision/);
});

test('publishing fills only missing browsers from their newest usable report', () => {
  const { completeReport } = require('./complete-report');
  const report = (...names) => ({
    all_tests: names.map(browser => ({ browser, reportedVersion: '1', testResults: { ok: true } }))
  });
  const current = report('brave', 'chromium', 'firefox', 'ardia', 'safari');
  const recent = report('firefox', 'helium', 'helium', 'ladybird');
  recent.all_tests[3].testResults = {};
  const older = report('helium', 'ladybird');
  const result = completeReport(current, [recent, older]);
  assert.deepEqual(result.all_tests, [...current.all_tests, ...recent.all_tests.slice(1, 3), older.all_tests[1]]);
  assert.throws(() => completeReport(current, [recent]), /ladybird/);
  assert.deepEqual(completeReport(report(), [result]).all_tests.map(row => row.browser).sort(),
    result.all_tests.map(row => row.browser).sort());
});

test('saved builds use version-specific publication dates and never substitute the test date', () => {
  const { dateReport } = require('./complete-report');
  const trial = { browser: 'ardia', reportedVersion: '0.2.53-nightly.2', timeStarted: '2026-12-21' };
  const calls = [];
  const report = dateReport({ all_tests: [trial, { ...trial }, { browser: 'brave', reportedVersion: '160.1.104.10' }] }, endpoint => {
    calls.push(endpoint);
    return '2026-12-20T23:59:22Z';
  });
  assert.deepEqual(calls, ['ardia-browser/ardia/releases/tags/v0.2.53-nightly.2', 'brave/brave-browser/releases/tags/v1.104.10']);
  assert.ok(report.all_tests.every(row => row.buildDate.date === '2026-12-20'));
  assert.throws(() => dateReport({ all_tests: [{ browser: 'firefox', timeStarted: '2026-12-21' }] }), /Missing release date/);
});
