// The tracker page counts any load error as blocked, so a dead link passes in
// every browser. Load each passed tracker from the runner, which blocks
// nothing, and mark the test as failed to run if the link itself is dead.
const { sleepMs } = require('./utils');

const attempts = 3;

// Returns why the link is dead, or undefined if the server still has it. Other
// error codes can be a response to a client that is not a browser.
const deadLink = async (url, request = fetch, retryMs = 2000) => {
  let reason;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await request(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(15000)
      });
      await response.body?.cancel();
      if (![404, 410].includes(response.status)) return undefined;
      reason = `link returns ${response.status}`;
    } catch (error) {
      reason = `link cannot be reached (${error.cause?.code ?? error.name})`;
    }
    if (attempt < attempts) await sleepMs(retryMs);
  }
  return reason;
};

const markDeadTrackers = async (trackers, check = deadLink) =>
  Object.fromEntries(await Promise.all(Object.entries(trackers).map(async ([name, result]) => {
    const reason = result.passed ? await check(result.url) : undefined;
    if (!reason) return [name, result];
    console.log(`Tracker test for ${name} is not valid: ${reason}`);
    const { url, description } = result;
    return [name, { url, description, testFailed: true, result: reason }];
  })));

module.exports = { deadLink, markDeadTrackers };
