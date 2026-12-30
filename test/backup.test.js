'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeBackup, readBackup } = require('../lib/backup');

const rules = [{ id: 'docs', name: 'Docs', enabled: true, extensions: ['.pdf'], destination: 'C:\\Docs' }];
const settings = { delaySeconds: 300, dryRun: false, notifications: 'daily', digestLastSent: '2026-12-01', quietStart: '22:00', quietEnd: '08:00', setupDone: true };

test('a backup round-trips rules and shared settings only', () => {
  const text = JSON.stringify(makeBackup({ rules, settings }));
  const back = readBackup(text);
  assert.deepEqual(back.rules, rules);
  assert.equal(back.settings.quietStart, '22:00');
  assert.equal('digestLastSent' in back.settings, false);
  assert.equal('setupDone' in back.settings, false);
});

test('a file that is not a rules backup is refused', () => {
  assert.throws(() => readBackup('not json'), /valid backup/);
  assert.throws(() => readBackup('{"kind":"other","rules":[]}'), /isn't a Folder Tidy rules backup/);
  assert.throws(() => readBackup(JSON.stringify({ kind: 'folder-tidy-rules', rules: [] })), /no rules/);
});
