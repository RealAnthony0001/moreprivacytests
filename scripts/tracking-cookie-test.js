// The proxy keys cookies and recorded leaks by session ID. Repeat both pages
// together so late responses from the first attempt cannot affect the score.
const runCookiePages = async (session, urls, runPageTest, resetSession) => {
  const probe = async () => {
    for (const url of urls) await runPageTest(session, url, 45000);
  };
  try {
    await probe();
  } catch (error) {
    if (error.code !== 'EVENT_TIMEOUT') throw error;
    console.log('Retrying tracking cookie pages after timeout', error.message);
    await session.browser.kill();
    await resetSession();
    await session.browser.launch(false);
    await probe();
  }
};

module.exports = { runCookiePages };
