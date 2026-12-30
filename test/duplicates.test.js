'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findDuplicates } = require('../lib/duplicates');
const { findBigOld } = require('../lib/big-old');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ft-test-'));
}

test('finds identical files in subfolders, newest copy first', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'Finance'));
  const a = path.join(root, 'invoice.pdf');
  const b = path.join(root, 'Finance', 'invoice-copy.pdf');
  fs.writeFileSync(a, 'same bytes');
  fs.writeFileSync(b, 'same bytes');
  fs.writeFileSync(path.join(root, 'other.pdf'), 'different!');
  const old = new Date('2025-01-01');
  fs.utimesSync(b, old, old);
  const groups = findDuplicates([root]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].copies.map((c) => c.file), [a, b]);
});

test('no duplicates when every file is different', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'one.txt'), 'abc');
  fs.writeFileSync(path.join(root, 'two.txt'), 'xyz');
  assert.deepEqual(findDuplicates([root]), []);
});

test('big old files: only top level, big enough and old enough', () => {
  const root = tmp();
  const big = path.join(root, 'old.iso');
  fs.writeFileSync(big, Buffer.alloc(2048));
  fs.writeFileSync(path.join(root, 'new.iso'), Buffer.alloc(2048));
  fs.writeFileSync(path.join(root, 'small.txt'), 'x');
  const old = new Date('2025-01-01');
  fs.utimesSync(big, old, old);
  const now = new Date('2026-12-30').getTime();
  const found = findBigOld(root, { minBytes: 1024, olderThanDays: 180, now });
  assert.deepEqual(found.map((f) => f.file), [big]);
});
