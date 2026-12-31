'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findVersions, readName, setAside } = require('../lib/versions');
const { History } = require('../lib/history');
const { undoEntry } = require('../lib/organiser');

// Makes files in a temp folder, oldest first, a day apart.
function make(names, { sameTime = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-ver-'));
  names.forEach((name, i) => {
    const file = path.join(root, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, name);
    const when = new Date(Date.UTC(2026, 0, sameTime ? 1 : i + 1));
    fs.utimesSync(file, when, when);
  });
  return root;
}
const kept = (g) => path.basename(g.keep);
const names = (g) => g.versions.map((v) => path.basename(v.file));

test('reads what a name claims', () => {
  const base = (n) => readName(n).base;
  assert.equal(base('Banner_v3_FINAL.png'), 'banner');
  assert.equal(base('banner-final-v2.png'), 'banner');
  assert.equal(base('banner final USE THIS ONE.png'), 'banner');
  assert.equal(base('Brochure V1.2.pdf'), 'brochure');
  assert.equal(base('Brief - Copy (2).pdf'), 'brief');
  assert.equal(readName('Banner_v3_FINAL.png').number, 3);
  assert.equal(readName('Banner_v3_FINAL.png').says, 'final');
});

test('leaves ordinary names alone', () => {
  assert.equal(readName('final.pdf').base, 'final');
  assert.equal(readName('v2.png').base, 'v2');
  assert.equal(readName('Report 2026.pdf').base, 'report 2026');
  assert.equal(readName('semifinal.pdf').marked, false);
  assert.equal(readName('renew.pdf').marked, false);
  assert.equal(readName('cover 4.pdf').marked, false);
});

test('groups versions and keeps the newest when the names agree', () => {
  const [g, ...rest] = findVersions([make(['banner.png', 'banner_v2.png', 'banner_v3_FINAL.png'])]);
  assert.equal(rest.length, 0);
  assert.deepEqual(names(g), ['banner_v3_FINAL.png', 'banner_v2.png', 'banner.png']);
  assert.equal(kept(g), 'banner_v3_FINAL.png');
  assert.equal(g.sure, true);
  assert.match(g.reason, /highest version number and says “final”/);
});

test('is not sure when an older file claims to be the final one', () => {
  for (const [older, newer, why] of [
    ['banner_final.png', 'banner_v2.png', /banner_final\.png says “final”/],
    ['banner_approved.png', 'banner_final.png', /says “approved”/],
    ['banner_v4.png', 'banner_v3.png', /banner_v4\.png has a higher version number/],
    ['banner_v2.png', 'banner.png', /higher version number/],
  ]) {
    const [g] = findVersions([make([older, newer])]);
    assert.equal(g.sure, false, `${older} then ${newer}`);
    assert.equal(kept(g), newer);
    assert.match(g.reason, why);
  }
});

test('a later number beats an earlier "final"', () => {
  const [g] = findVersions([make(['banner_v3_final.png', 'banner_v4.png'])]);
  assert.equal(g.sure, true);
  assert.equal(kept(g), 'banner_v4.png');
});

test('is not sure when the dates are the same', () => {
  const [g] = findVersions([make(['a_v1.png', 'a_v2.png'], { sameTime: true })]);
  assert.equal(g.sure, false);
  assert.equal(kept(g), 'a_v2.png');
});

test('never groups photo sets, numbered files or different types', () => {
  const root = make([
    'holiday (1).jpg', 'holiday (2).jpg', 'IMG_0001.jpg', 'IMG_0002.jpg', 'page 1.pdf', 'page 2.pdf',
    'logo.png', 'logo new.png', 'poster_v1.psd', 'poster_final.png', 'Report 2025.pdf', 'Report 2026.pdf',
  ]);
  assert.deepEqual(findVersions([root]), []);
});

test('only groups files in the same folder, and skips Old versions and Links', () => {
  const root = make([
    'A/ad_v1.png', 'B/ad_v2.png', 'A/Old versions/x_v1.png', 'A/Old versions/x_v2.png', 'A/Links/y_v1.png', 'A/Links/y_v2.png',
  ]);
  assert.deepEqual(findVersions([root]), []);
});

test('leaves out ignored files, and lists a folder once even if it is given twice', () => {
  const root = make(['Job/ad_v1.png', 'Job/ad_v2.png', 'Job/ad_v3.png']);
  const groups = findVersions([root, path.join(root, 'Job')], { ignored: [path.join(root, 'Job', 'ad_v1.png')] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].versions.length, 2);
});

test('warns when a layout file in the same project might link to them', () => {
  const root = make(['Job/Image/ad_v1.png', 'Job/Image/ad_v2.png', 'Job/Project Files/leaflet.indd', 'Other/Image/b_v1.png', 'Other/Image/b_v2.png']);
  const byName = Object.fromEntries(findVersions([root]).map((g) => [g.name, g.linked]));
  assert.deepEqual(byName, { ad: true, b: false });
});

test('versions of a layout file do not warn about themselves', () => {
  const [g] = findVersions([make(['Job/leaflet_v1.ai', 'Job/leaflet_v2.ai'])]);
  assert.equal(g.linked, false);
});

test('sets the old ones aside, and undo puts them back', () => {
  const root = make(['ad_v1.png', 'ad_v2.png', 'ad_v3.png']);
  const history = new History(path.join(root, 'history.json'));
  const [g] = findVersions([root]);
  const results = setAside(g, g.keep, { dryRun: false, history });
  assert.equal(results.filter((r) => r.ok).length, 2);
  assert.ok(fs.existsSync(path.join(root, 'ad_v3.png')));
  assert.deepEqual(fs.readdirSync(path.join(root, 'Old versions')).sort(), ['ad_v1.png', 'ad_v2.png']);
  assert.deepEqual(findVersions([root]), []);
  for (const entry of [...history.entries]) assert.equal(undoEntry(entry, history).ok, true);
  assert.ok(fs.existsSync(path.join(root, 'ad_v1.png')) && fs.existsSync(path.join(root, 'ad_v2.png')));
});

test('a dry run moves nothing', () => {
  const root = make(['ad_v1.png', 'ad_v2.png']);
  const [g] = findVersions([root]);
  assert.equal(setAside(g, g.keep, { dryRun: true })[0].ok, true);
  assert.ok(fs.existsSync(path.join(root, 'ad_v1.png')));
  assert.ok(!fs.existsSync(path.join(root, 'Old versions')));
});

test('nothing moves if the one to keep has gone, or was never offered', () => {
  const root = make(['ad_v1.png', 'ad_v2.png']);
  const history = new History(path.join(root, 'history.json'));
  const [g] = findVersions([root]);
  assert.equal(setAside(g, path.join(root, 'else.png'), { history })[0].ok, false);
  fs.unlinkSync(g.keep);
  assert.equal(setAside(g, g.keep, { history })[0].ok, false);
  assert.ok(fs.existsSync(path.join(root, 'ad_v1.png')));
});

test('an older file with the same name in Old versions is never overwritten', () => {
  const root = make(['Old versions/ad_v1.png', 'ad_v1.png', 'ad_v2.png']);
  const history = new History(path.join(root, 'history.json'));
  const [g] = findVersions([root]);
  setAside(g, g.keep, { dryRun: false, history });
  assert.deepEqual(fs.readdirSync(path.join(root, 'Old versions')).sort(), ['ad_v1 (2).png', 'ad_v1.png']);
});
