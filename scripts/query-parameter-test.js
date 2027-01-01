// Tracking query parameters that upstream's test does not cover. A local page
// links to upstream's query page on another site, as in the main test. That
// page reports the parameters that it received.
const { randomUUID } = require('node:crypto');
const { serveLocalPages } = require('./local-pages');
const { sleepMs } = require('./utils');

const queryPage = 'https://test-pages.privacytests.org/query.html';
const resultsUrl = 'https://results.privacytests.org/results';

const extraParameters = {
  // https://github.com/privacytests/privacytests/issues/121
  gbraid: 'Google Ads click parameter for iOS apps',
  wbraid: 'Google Ads click parameter for iOS, from web to app',
  // https://github.com/privacytests/privacytests/issues/184
  wt_mc: 'Webtrekk (Mapp) campaign tracking parameter',
  wt_zmc: 'Webtrekk (Mapp) campaign tracking parameter'
};

// A parameter that the main test covers too. If the browser removed it there
// but not here, its filters were not active and this page load proves nothing.
const control = 'gclid';

// manual stops upstream's page from moving on to the next upstream test.
const queryUrl = (sessionId, secret) => {
  const url = new URL(queryPage);
  url.search = new URLSearchParams({
    controlParam: secret,
    [control]: secret,
    ...Object.fromEntries(Object.keys(extraParameters).map(name => [name, secret])),
    sessionId,
    manual: 'true'
  });
  return url.href;
};

const linkPage = url => `<!DOCTYPE html>
<title>Tracking query parameter test</title>
<script>
addEventListener('load', () => setTimeout(() => { location.href = ${JSON.stringify(url)}; }, 500));
</script>`;

const fetchReceived = async (sessionId) => {
  const url = `${resultsUrl}?raw=true&sessionId=${encodeURIComponent(sessionId)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  // The reply is empty until a page has posted results.
  return JSON.parse(await response.text() || '{}').query;
};

// controlParam tells this page load apart from the main test's.
const waitForReceived = async (sessionId, secret, read, { polls, pollMs }) => {
  for (let poll = 0; poll < polls; poll++) {
    await sleepMs(pollMs);
    try {
      const received = await read(sessionId);
      if (received?.controlParam === secret) return received;
    } catch (error) {
      console.log('extra query parameters: cannot read results', error.message);
    }
  }
};

const failure = (received, mainQuery) => {
  if (!received) return 'timeout';
  if (mainQuery?.[control]?.passed && received[control] !== undefined) return `${control} was removed only in the main test`;
};

const scoreParameters = (received, mainQuery) => {
  const result = failure(received, mainQuery);
  return Object.fromEntries(Object.entries(extraParameters).map(([name, description]) => [name, result
    ? { testFailed: true, result, description }
    : { value: received[name], passed: received[name] === undefined, description }]));
};

const runExtraQueryTests = async (browserSession, mainQuery,
  { read = fetchReceived, attempts = 2, polls = 30, pollMs = 1000 } = {}) => {
  const sessionId = browserSession.websocket._sessionId;
  let received;
  for (let attempt = 1; attempt <= attempts && failure(received, mainQuery); attempt++) {
    const secret = randomUUID();
    const server = await serveLocalPages({
      '/link.html': () => ({ body: linkPage(queryUrl(sessionId, secret)) })
    });
    try {
      await browserSession.browser.openUrl(`http://localhost:${server.port}/link.html`);
      received = await waitForReceived(sessionId, secret, read, { polls, pollMs });
    } finally {
      server.close();
    }
  }
  return scoreParameters(received, mainQuery);
};

module.exports = { extraParameters, runExtraQueryTests };
