// The writes, the restart and the reads belong together, so repeat all of them.
// A new result session gives the retry its own keys.
const runSessionProbe = async (session, probe, resetSession) => {
  try {
    return await probe();
  } catch (error) {
    if (error.code !== 'EVENT_TIMEOUT' && error.websocketCloseCode !== 1006) throw error;
    console.log('Retrying cross-session tests', error.message);
    await session.browser.kill();
    await resetSession();
    await session.browser.launch(false);
    return probe();
  }
};

module.exports = { runSessionProbe };
