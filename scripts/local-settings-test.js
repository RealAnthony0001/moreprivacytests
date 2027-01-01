// Settings probes that upstream's page does not have. This computer serves
// them under two host names, which browsers treat as different websites.
const fs = require('node:fs');
const path = require('node:path');
const { text } = require('node:stream/consumers');
const { serveLocalPages } = require('./local-pages');

const hosts = ['localhost', '127.0.0.1'];
const script = path.join(__dirname, '../static/localSettings.js');

const probeHost = async (browser, host, timeoutMs) => {
  let report;
  let timer;
  const reported = new Promise((resolve, reject) => {
    report = resolve;
    timer = setTimeout(() => reject(new Error(`no results from ${host}`)), timeoutMs);
  });
  // The page cannot report before it is opened, but the timer can fire first.
  reported.catch(() => {});
  const server = await serveLocalPages({
    '/settings.html': () => ({
      body: '<!DOCTYPE html><title>Settings tests</title><body><script src="/settings.js"></script></body>'
    }),
    '/settings.js': () => ({ type: 'text/javascript', body: fs.readFileSync(script) }),
    '/accept-language': request => ({ type: 'text/plain', body: request.headers['accept-language'] ?? '' }),
    '/results': async request => {
      report(JSON.parse(await text(request)));
      return { type: 'text/plain' };
    }
  });
  try {
    await browser.openUrl(`http://${host}:${server.port}/settings.html`);
    return await reported;
  } finally {
    clearTimeout(timer);
    server.close();
  }
};

// Returns one result map per host, or none if a page never reports back. A
// failure here only leaves out these rows.
const runLocalSettingsPages = async (browserSession, timeoutMs = 20000) => {
  try {
    const perHost = [];
    for (const host of hosts) perHost.push(await probeHost(browserSession.browser, host, timeoutMs));
    return perHost;
  } catch (error) {
    console.log('local settings pages failed', error.message);
    return [];
  }
};

module.exports = { runLocalSettingsPages };
