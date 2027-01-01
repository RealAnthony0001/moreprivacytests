// Settings probes served from the computer running the tests, see
// scripts/local-settings-test.js. They add to settingsFingerprinting.js.

// The tags in the Accept-Language header, without the weights that some
// browsers vary between websites.
const headerLanguages = async () => {
  const header = await (await fetch('/accept-language')).text();
  return header.split(',').map(tag => tag.split(';')[0].trim()).filter(Boolean);
};

const localSettingsTests = [
  {
    name: 'Primary language',
    description: 'Checks if the browser reveals your system\'s first preferred language, through navigator.languages or the Accept-Language header.',
    probe: async () => `${navigator.languages[0]}, header ${(await headerLanguages())[0]}`
  },
  {
    name: 'Additional languages',
    description: 'Checks if the browser reveals which other languages you have added in your system settings, through navigator.languages or the Accept-Language header.',
    // Browsers add English and the base language by themselves, so only look
    // for the second languages that the test sets.
    probe: async () => {
      const all = [...navigator.languages, ...await headerLanguages()];
      const added = all.map(tag => tag.split('-')[0]).filter(tag => ['de', 'es'].includes(tag));
      return [...new Set(added)].join(' ') || 'not-detected';
    }
  }
];

const runTests = async () => {
  const results = {};
  for (const { name, description, probe } of localSettingsTests) {
    try {
      results[name] = { description, value: String(await probe()) };
    } catch (e) {
      results[name] = { description, error: e.toString() };
    }
  }
  await fetch('/results', { method: 'POST', body: JSON.stringify(results) });
};

runTests();
