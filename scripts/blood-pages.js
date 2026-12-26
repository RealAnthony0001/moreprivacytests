// Open pages in Blood Browser over DevTools.
//
// Blood Browser 0.1.1 can commit a navigation but never create the document
// after some tracker scripts have run on the page before it. Loading the same
// address again recovers. The stalled page has run no scripts, so this cannot
// repeat or skip a test.

const { waitForDevToolsEndpoint, connectDevTools } = require('./chrome-extension');
const { sleepMs } = require('./utils');

const POLL_MS = 4000;
const STALLED_POLLS = 3;
const MAX_ERRORS = 3;
const MAX_RELOADS = 2;
const REPORT_POLLS = 10;

const EMPTY_PAGE = 'document.readyState === "loading" && !document.documentElement ? location.href : ""';

const PAGE_STATE = '[location.href, document.readyState, "frames: " + frames.length, document.body?.innerText.slice(0, 200)].join(" | ")';

// Watch until the browser closes. `cdp` rejects once its connection is gone.
const recoverStalledPages = async (cdp, sessionId, sleep = sleepMs) => {
  let stalledUrl = '';
  let polls = 0;
  let errors = 0;
  let unchanged = 0;
  let lastState;
  const reloads = new Map();
  while (errors < MAX_ERRORS) {
    await sleep(POLL_MS);
    try {
      const { result } = await cdp.send('Runtime.evaluate', { expression: EMPTY_PAGE, returnByValue: true }, sessionId);
      const url = result.value;
      errors = 0;
      // Log a page that stops changing once, to explain later timeouts.
      const state = (await cdp.send('Runtime.evaluate', { expression: PAGE_STATE, returnByValue: true }, sessionId)).result.value;
      unchanged = state === lastState ? unchanged + 1 : 0;
      lastState = state;
      if (unchanged === REPORT_POLLS) console.log('Blood Browser page unchanged for 40 s:', state);
      polls = url && url === stalledUrl ? polls + 1 : 1;
      stalledUrl = url;
      if (!url || polls < STALLED_POLLS || (reloads.get(url) ?? 0) >= MAX_RELOADS) continue;
      reloads.set(url, (reloads.get(url) ?? 0) + 1);
      stalledUrl = '';
      console.log('Blood Browser left an empty page, loading it again:', url);
      await cdp.send('Page.navigate', { url }, sessionId);
    } catch (error) {
      if (++errors === MAX_ERRORS) console.log('Stopped watching a Blood Browser page:', error.message);
    }
  }
};

const openPage = async (userDataDir, url) => {
  const { host } = new URL(await waitForDevToolsEndpoint(userDataDir));
  const response = await fetch(`http://${host}/json/new?${url}`, { method: 'PUT' });
  if (!response.ok) throw new Error(`Cannot open a tab: ${response.status} ${await response.text()}`);
  const { id: targetId } = await response.json();
  const cdp = await connectDevTools(userDataDir);
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  recoverStalledPages(cdp, sessionId).finally(() => cdp.close());
};

module.exports = { openPage, recoverStalledPages };
