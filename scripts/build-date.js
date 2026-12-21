const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const buildDate = (published, headers) => {
  // Ignore timestamps on redirects to the actual installer.
  const response = headers.trim().split(/\r?\n\r?\n/).pop();
  const modified = response.match(/^last-modified:\s*(.+)$/im)?.[1];
  for (const [value, source] of [[published, 'publisher'], [modified, 'installer']]) {
    if (Number.isFinite(Date.parse(value))) {
      return { date: new Date(value).toISOString().slice(0, 10), source };
    }
  }
};

// Keep metadata outside the signed bundle and invalidate it on replacement.
const metadataPath = app => {
  const stat = fs.statSync(path.join(app, 'Contents', 'Info.plist'));
  return path.join(os.tmpdir(), `privacytests-${stat.dev}-${stat.ino}-${stat.mtimeMs}.json`);
};

const saveBuildDate = (app, value) => {
  try {
    fs.writeFileSync(metadataPath(app), JSON.stringify(value ?? null), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') console.warn('Cannot save build date', error.message);
  }
};

const readBuildDate = app => {
  try {
    return JSON.parse(fs.readFileSync(metadataPath(app), 'utf8')) ?? undefined;
  } catch {
    return undefined;
  }
};

module.exports = { buildDate, saveBuildDate, readBuildDate };
