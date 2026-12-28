'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { DEFAULT_RULES, matchRule } = require('../lib/rules');
const { uniquePath, moveFile, moveBack } = require('../lib/mover');
const { History } = require('../lib/history');
const { isProtectedPath, isPartialDownload, isTopLevel, isIgnored } = require('../lib/safety');
const { planFile, applyPlan, undoEntry } = require('../lib/organiser');

// Test folders live inside the project, not in the temp folder. The temp folder is under
// AppData, which the app treats as protected, so planFile would correctly skip it.
const TEST_ROOT = path.join(__dirname, '..', 'tmp-tests');
after(() => fs.rmSync(TEST_ROOT, { recursive: true, force: true }));

function tempDir() {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TEST_ROOT, 'run-'));
}

test('matchRule: first enabled match wins, case-insensitive', () => {
  const rules = [
    { id: 'a', enabled: true, extensions: ['.pdf'], namePattern: 'invoice', destination: 'X' },
    { id: 'b', enabled: true, extensions: ['.pdf'], namePattern: '', destination: 'Y' },
  ];
  assert.equal(matchRule('Invoice-May.PDF', rules).id, 'a');
  assert.equal(matchRule('notes.pdf', rules).id, 'b');
});

test('matchRule: disabled rules are skipped and unknown types return null', () => {
  const rules = [{ id: 'a', enabled: false, extensions: ['.zip'], namePattern: '', destination: 'X' }];
  assert.equal(matchRule('pack.zip', rules), null);
  assert.equal(matchRule('mystery.xyz', DEFAULT_RULES), null);
});

test('uniquePath: adds a number instead of overwriting', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'invoice.pdf'), 'a');
  fs.writeFileSync(path.join(dir, 'invoice (2).pdf'), 'b');
  assert.equal(uniquePath(dir, 'invoice.pdf'), path.join(dir, 'invoice (3).pdf'));
});

test('moveFile then moveBack restores the file to its original place', () => {
  const src = tempDir();
  const dest = path.join(tempDir(), 'Sorted');
  const original = path.join(src, 'photo.jpg');
  fs.writeFileSync(original, 'pixels');

  const moved = moveFile(original, dest);
  assert.ok(!fs.existsSync(original));
  assert.equal(fs.readFileSync(moved, 'utf8'), 'pixels');

  const restored = moveBack(moved, original);
  assert.equal(restored, original);
  assert.equal(fs.readFileSync(original, 'utf8'), 'pixels');
});

test('History: add, undoable, markUndone, and days-based cleanup', () => {
  const file = path.join(tempDir(), 'history.json');
  let now = Date.parse('2026-10-01T00:00:00Z');
  const history = new History(file, 30, () => now);

  const first = history.add({ from: 'a', to: 'b', ruleId: 'r' });
  assert.equal(history.undoable().length, 1);
  history.markUndone(first.id);
  assert.equal(history.undoable().length, 0);

  history.add({ from: 'c', to: 'd', ruleId: 'r' });
  now += 31 * 24 * 60 * 60 * 1000;
  history.add({ from: 'e', to: 'f', ruleId: 'r' });
  assert.equal(history.entries.length, 1, 'entries older than 30 days are dropped');
});

// Windows paths are checked with Windows path rules, so these pass on any system.
const WIN = { pathApi: path.win32, home: 'C:\\Users\\tom' };

test('isProtectedPath: "@" and "." folders and system locations are protected', () => {
  assert.equal(isProtectedPath('C:\\Users\\tom\\Documents\\@archives\\x.pdf', WIN), true);
  assert.equal(isProtectedPath('C:\\Users\\tom\\Documents\\.git\\x.txt', WIN), true);
  assert.equal(isProtectedPath('C:\\Windows\\System32\\x.dll', WIN), true);
  assert.equal(isProtectedPath('C:\\Users\\tom\\AppData\\Local\\x.tmp', WIN), true);
  assert.equal(isProtectedPath('C:\\Users\\tom\\OneDrive\\x.pdf', WIN), true);
  assert.equal(isProtectedPath('C:\\Users\\tom\\Documents\\Invoices\\x.pdf', WIN), false);
});

test('isProtectedPath: Windows junctions inside Documents (My Music etc.) are protected', () => {
  assert.equal(isProtectedPath('C:\\Users\\tom\\Documents\\My Music', WIN), true);
  assert.equal(isProtectedPath('C:\\Users\\tom\\Documents\\my pictures\\x.jpg', WIN), true);
  assert.equal(isProtectedPath('C:\\Users\\tom\\Documents\\My Videos', WIN), true);
});

// macOS paths are checked with POSIX rules, so these pass on any system.
const MAC = { pathApi: path.posix, home: '/Users/tom' };

test('isProtectedPath: macOS system, Library and "@" or "." locations are protected', () => {
  assert.equal(isProtectedPath('/Users/tom/Library/Mobile Documents/x.pdf', MAC), true);
  assert.equal(isProtectedPath('/Users/tom/Library/CloudStorage/Dropbox/x.pdf', MAC), true);
  assert.equal(isProtectedPath('/System/Library/x.plist', MAC), true);
  assert.equal(isProtectedPath('/Users/tom/Documents/@archives/x.pdf', MAC), true);
  assert.equal(isProtectedPath('/Users/tom/Documents/.git/x.txt', MAC), true);
  assert.equal(isProtectedPath('/Users/tom/Documents/Invoices/x.pdf', MAC), false);
  assert.equal(isProtectedPath('/Users/tom/Downloads/Library notes.pdf', MAC), false);
});

test('isPartialDownload: browser partial files are skipped', () => {
  assert.equal(isPartialDownload('file.crdownload'), true);
  assert.equal(isPartialDownload('file.part'), true);
  assert.equal(isPartialDownload('file.pdf'), false);
});

test('planFile: skips files already in their destination folder (no loop)', () => {
  const dest = path.join(tempDir(), 'Invoices');
  fs.mkdirSync(dest, { recursive: true });
  const file = path.join(dest, 'invoice.pdf');
  fs.writeFileSync(file, 'x');
  const rules = [{ id: 'docs', enabled: true, extensions: ['.pdf'], namePattern: '', destination: dest }];
  assert.equal(planFile(file, rules), null);
});

test('planFile + applyPlan: moves a matching file and logs it; dry-run moves nothing', () => {
  const downloads = tempDir();
  const dest = path.join(tempDir(), 'Documents');
  const file = path.join(downloads, 'report.pdf');
  fs.writeFileSync(file, 'x');
  const rules = [{ id: 'docs', enabled: true, extensions: ['.pdf'], namePattern: '', destination: dest }];
  const history = new History(path.join(tempDir(), 'h.json'));

  const dry = applyPlan(planFile(file, rules), { dryRun: true, history });
  assert.equal(dry.dryRun, true);
  assert.ok(fs.existsSync(file), 'dry-run must not move the file');

  const done = applyPlan(planFile(file, rules), { dryRun: false, history });
  assert.ok(!fs.existsSync(file));
  assert.ok(fs.existsSync(done.to));
  assert.equal(history.undoable().length, 1);
});

test('undoEntry: restores a moved file and reports when it is missing', () => {
  const downloads = tempDir();
  const dest = path.join(tempDir(), 'Documents');
  const file = path.join(downloads, 'report.pdf');
  fs.writeFileSync(file, 'x');
  const rules = [{ id: 'docs', enabled: true, extensions: ['.pdf'], namePattern: '', destination: dest }];
  const history = new History(path.join(tempDir(), 'h.json'));

  const done = applyPlan(planFile(file, rules), { dryRun: false, history });
  const entry = history.get(done.entryId);
  assert.deepEqual(undoEntry(entry, history).ok, true);
  assert.ok(fs.existsSync(file));
  assert.equal(history.get(entry.id).undone, true);

  const again = { ...entry, undone: false, to: path.join(dest, 'gone.pdf') };
  assert.equal(undoEntry(again, history).reason, "Can't undo: file no longer there");
});

const { explainFile, scanFolders, suggestRules } = require('../lib/scan');

// A file old enough that the "just changed" check does not apply.
function oldFile(filePath, text = 'x') {
  fs.writeFileSync(filePath, text);
  const past = new Date(Date.now() - 60 * 1000);
  fs.utimesSync(filePath, past, past);
  return filePath;
}

test('explainFile: gives a reason for every file it would leave alone', () => {
  const dir = tempDir();
  const dest = path.join(dir, 'Docs');
  const rules = [
    { id: 'docs', name: 'Docs', enabled: true, extensions: ['.pdf'], namePattern: '', destination: dest },
    { id: 'inv', name: 'Invoices', enabled: true, extensions: ['.xlsx'], namePattern: 'invoice', destination: dest },
    { id: 'zip', name: 'Archives', enabled: false, extensions: ['.zip'], namePattern: '', destination: dest },
    { id: 'img', name: 'Images', enabled: true, extensions: ['.png'], namePattern: '', destination: '' },
  ];
  const reason = (name, opts) => explainFile(oldFile(path.join(dir, name)), rules, opts).reason;

  assert.equal(reason('report.pdf'), 'match');
  assert.equal(reason('mystery.xyz'), 'no-rule');
  assert.equal(reason('README'), 'no-extension');
  assert.equal(reason('pack.zip'), 'rule-off');
  assert.equal(reason('budget.xlsx'), 'name-mismatch');
  assert.equal(reason('shot.png'), 'no-destination');
  assert.equal(reason('film.crdownload'), 'downloading');
  assert.equal(reason('locked.pdf', { locked: () => true }), 'locked');

  fs.writeFileSync(path.join(dir, 'fresh.pdf'), 'x');
  assert.equal(explainFile(path.join(dir, 'fresh.pdf'), rules).reason, 'too-new');

  fs.mkdirSync(dest, { recursive: true });
  assert.equal(explainFile(oldFile(path.join(dest, 'done.pdf')), rules).reason, 'already-there');
});

test('scanFolders: checks the top of each enabled folder only', () => {
  const downloads = tempDir();
  const other = tempDir();
  oldFile(path.join(downloads, 'a.pdf'));
  fs.mkdirSync(path.join(downloads, 'Mine'));
  oldFile(path.join(downloads, 'Mine', 'b.pdf'));
  oldFile(path.join(other, 'c.pdf'));
  const rules = [{ id: 'docs', name: 'Docs', enabled: true, extensions: ['.pdf'], namePattern: '', destination: path.join(tempDir(), 'D') }];

  const results = scanFolders([{ path: downloads, enabled: true }, { path: other, enabled: false }], rules);
  assert.deepEqual(results.map((r) => path.basename(r.file)), ['a.pdf']);
  assert.ok(fs.existsSync(path.join(downloads, 'a.pdf')), 'a scan never moves anything');
});

test('suggestRules: extends a matching default rule, or groups types into a new rule', () => {
  const rules = DEFAULT_RULES.map((r) => ({ ...r, destination: 'X' }));
  const results = ['a.svg', 'b.svg', 'c.psd', 'd.ai', 'e.qqq'].map((name) => ({ file: name, ext: path.extname(name), reason: 'no-rule' }));
  results.push({ file: 'f.pdf', ext: '.pdf', reason: 'match' });

  const suggestions = suggestRules(results, rules);
  assert.deepEqual(suggestions[0], { kind: 'extend', ruleId: 'images', name: 'Images', extensions: ['.svg'], count: 2, examples: ['a.svg', 'b.svg'] });
  const design = suggestions.find((s) => s.name === 'Design files');
  assert.deepEqual(design.extensions, ['.psd', '.ai']);
  assert.equal(design.count, 2);
  assert.ok(suggestions.some((s) => s.kind === 'new' && s.name === 'QQQ files'));
  assert.equal(suggestions.length, 3);
});

test('isTopLevel: only files straight inside a watched folder are tidied', () => {
  const docs = path.join(path.sep, 'home', 'tom', 'Documents');
  assert.equal(isTopLevel(path.join(docs, 'invoice.pdf'), [docs]), true);
  assert.equal(isTopLevel(path.join(docs, 'Work', 'Client', 'brief.pdf'), [docs]), false);
  assert.equal(isTopLevel(path.join(docs, 'Sorted', 'old.pdf'), [docs]), false);
  assert.equal(isTopLevel(path.join(docs.toUpperCase(), 'a.pdf'), [docs]), true, 'case does not matter on Windows');
  assert.equal(isTopLevel(path.join(docs, 'a.pdf'), []), false);
});

test('canUpdate: only the installed app updates itself', () => {
  const { canUpdate } = require('../lib/updater');
  assert.equal(canUpdate({ isPackaged: true }, {}, 'win32'), true);
  assert.equal(canUpdate({ isPackaged: false }, {}, 'win32'), false, 'dev build');
  assert.equal(canUpdate({ isPackaged: true }, { PORTABLE_EXECUTABLE_DIR: 'C:\\x' }, 'win32'), false, 'portable exe');
  assert.equal(canUpdate({ isPackaged: true }, {}, 'darwin'), false, 'unsigned Mac builds');
});

test('digest isDue: once a day after the set time, catching up if the PC was off', () => {
  const { isDue } = require('../lib/digest');
  const at = (d, h, m = 0) => new Date(2026, 9, d, h, m).getTime();
  assert.equal(isDue(at(31, 17, 59), '18:00', null), false, 'before the time');
  assert.equal(isDue(at(31, 18, 0), '18:00', null), true);
  assert.equal(isDue(at(31, 21), '18:00', new Date(at(31, 18, 1)).toISOString()), false, 'already sent today');
  assert.equal(isDue(at(31, 9), '18:00', new Date(at(29, 18)).toISOString()), false, 'not yet today');
  assert.equal(isDue(at(31, 19), '18:00', new Date(at(29, 18)).toISOString()), true, 'catches up after a day off');
});

test('buildDigest: summarises moves, dry runs and files that need a look', () => {
  const { buildDigest } = require('../lib/digest');
  const rules = [{ id: 'images', name: 'Images' }, { id: 'documents', name: 'Documents' }];
  const moves = [{ ruleId: 'images' }, { ruleId: 'images' }, { ruleId: 'documents' }, { ruleId: 'images', undone: true }];
  assert.equal(buildDigest({ moves: [], rules }), null, 'nothing to say');
  assert.deepEqual(buildDigest({ moves, needsLook: 2, rules }), {
    title: 'Your tidy-up today',
    body: 'Moved 3 files (Images 2, Documents 1). 2 files need a look.',
  });
  assert.equal(buildDigest({ moves: [], dryRunCount: 1, needsLook: 1, rules }).body, 'Dry run: would have moved 1 file. 1 file needs a look.');
});

test('findClutter: duplicates, old installers and stalled downloads, top level only', () => {
  const { findClutter } = require('../lib/clutter');
  const dir = tempDir();
  const other = tempDir();
  const write = (p, body, daysOld = 0) => {
    fs.writeFileSync(p, body);
    const t = (Date.now() - daysOld * 864e5) / 1000;
    fs.utimesSync(p, t, t);
    return p;
  };
  write(path.join(dir, 'photo.jpg'), 'same', 5);
  write(path.join(dir, 'photo (2).jpg'), 'same', 1);
  write(path.join(other, 'photo copy.jpg'), 'same', 2);
  write(path.join(dir, 'different.jpg'), 'diff', 1);
  write(path.join(dir, 'setup.exe'), 'installer-old', 45);
  write(path.join(dir, 'new-setup.exe'), 'installer-new', 3);
  write(path.join(dir, 'film.mp4.crdownload'), 'partial', 10);
  write(path.join(dir, 'fresh.crdownload'), 'partial-new', 1);
  write(path.join(dir, 'empty-a.txt'), '', 1);
  write(path.join(dir, 'empty-b.txt'), '', 1);
  fs.mkdirSync(path.join(dir, 'Mine'));
  write(path.join(dir, 'Mine', 'photo.jpg'), 'same', 9);

  const found = findClutter([dir, other]);
  const byName = Object.fromEntries(found.map((c) => [path.basename(c.file), c]));
  assert.deepEqual(Object.keys(byName).sort(), ['film.mp4.crdownload', 'photo (2).jpg', 'photo copy.jpg', 'setup.exe']);
  assert.equal(byName['photo (2).jpg'].kind, 'duplicate');
  assert.equal(byName['photo (2).jpg'].message, 'Same as photo.jpg');
  assert.match(byName['photo copy.jpg'].message, /^Same as photo\.jpg in /);
  assert.equal(byName['setup.exe'].kind, 'installer');
  assert.equal(byName['film.mp4.crdownload'].kind, 'partial');
  assert.equal(found[0].kind, 'duplicate', 'duplicates come first');
  assert.ok(fs.existsSync(path.join(dir, 'setup.exe')), 'finding never deletes');
});

test('destinationFor: optional year or year/month subfolders by file date', () => {
  const { destinationFor } = require('../lib/rules');
  const date = new Date(2026, 9, 31);
  const rule = { destination: path.join('P', 'Pictures') };
  assert.equal(destinationFor(rule, date), rule.destination);
  assert.equal(destinationFor({ ...rule, subfolders: 'year' }, date), path.join(rule.destination, '2026'));
  assert.equal(destinationFor({ ...rule, subfolders: 'month' }, date), path.join(rule.destination, '2026', '10'));
  assert.equal(destinationFor({ destination: '', subfolders: 'year' }, date), '');
});

test('History.movedToday: counts moves since midnight that were not undone', () => {
  const now = new Date(2026, 9, 31, 15).getTime();
  const h = new History(path.join(tempDir(), 'h.json'), 30, () => now);
  h.entries = [
    { id: 'a', time: new Date(2026, 9, 31, 9).toISOString(), undone: false },
    { id: 'b', time: new Date(2026, 9, 31, 10).toISOString(), undone: true },
    { id: 'c', time: new Date(2026, 9, 30, 23).toISOString(), undone: false },
  ];
  assert.equal(h.movedToday(), 1);
});

test('ignored files are never planned, explained as ignored, and left out of clutter', () => {
  const { explainFile } = require('../lib/scan');
  const { findClutter } = require('../lib/clutter');
  const dir = tempDir();
  const file = path.join(dir, 'keep-me.pdf');
  fs.writeFileSync(file, 'x');
  fs.writeFileSync(path.join(dir, 'keep-me (2).pdf'), 'x');
  const rules = [{ id: 'docs', name: 'Docs', enabled: true, extensions: ['.pdf'], namePattern: '', destination: path.join(tempDir(), 'D') }];
  const ignored = [file.toUpperCase() === file ? file : file.replace('keep-me', 'KEEP-ME')];

  assert.equal(isIgnored(file, ignored), true, 'case does not matter');
  assert.equal(planFile(file, rules, ignored), null);
  assert.equal(explainFile(file, rules, { ignored }).reason, 'ignored');
  assert.deepEqual(findClutter([dir], { ignored: [path.join(dir, 'keep-me (2).pdf')] }), [], 'an ignored copy is not offered');
});
