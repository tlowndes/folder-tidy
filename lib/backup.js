'use strict';

// Export and import of rules and the settings that go with them. Watched folders are not included.
// Nothing here touches history, archive logs or stats.

const KIND = 'folder-tidy-rules';
const SHARED_SETTINGS = ['delaySeconds', 'dryRun', 'historyDays', 'notifications', 'digestTime', 'quietStart', 'quietEnd'];

function makeBackup({ rules, settings }, now = new Date()) {
  const picked = {};
  for (const key of SHARED_SETTINGS) if (key in settings) picked[key] = settings[key];
  return {
    kind: KIND,
    version: 1,
    exportedAt: now.toISOString(),
    rules,
    settings: picked,
  };
}

// Parses and checks a backup file. Throws with a plain message if it isn't one.
function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a valid backup");
  }
  if (!data || data.kind !== KIND || !Array.isArray(data.rules)) {
    throw new Error("That file isn't a Folder Tidy rules backup");
  }
  const rules = data.rules.filter((r) => r && typeof r.id === 'string' && typeof r.name === 'string');
  if (!rules.length) throw new Error('The backup has no rules in it');
  const settings = {};
  for (const key of SHARED_SETTINGS) if (key in (data.settings || {})) settings[key] = data.settings[key];
  return { rules, settings };
}

module.exports = { KIND, SHARED_SETTINGS, makeBackup, readBackup };
