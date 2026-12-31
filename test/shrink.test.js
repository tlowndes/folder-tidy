'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const { MB, aimFor, planPicture, uniqueName, shrinkPicture, saveSmallCopy, kindOf, MIN_WIDTH, isMadeBySendSmall } = require('../lib/shrink');

const TEST_ROOT = path.join(__dirname, '..', 'tmp-tests-shrink');
after(() => fs.rmSync(TEST_ROOT, { recursive: true, force: true }));
function tempDir() {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TEST_ROOT, 'run-'));
}
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('aimFor: email aims for 7 MB, custom sizes are honoured', () => {
  assert.equal(aimFor('email'), 7 * MB);
  assert.equal(aimFor('small'), 5 * MB);
  assert.equal(aimFor('custom', 2), 2 * MB);
  assert.throws(() => aimFor('custom', 0));
});

test('kindOf: only pictures it can shrink', () => {
  assert.equal(kindOf('Photo.JPG'), 'jpeg');
  assert.equal(kindOf('a.webp'), 'webp');
  assert.equal(kindOf('a.png'), 'png');
  assert.equal(kindOf('deck.pptx'), null);
});

test('planPicture: JPG lowers quality before size, and never goes below the width floor', () => {
  const steps = planPicture({ kind: 'jpeg', width: 4000 });
  assert.equal(steps[0].quality, 85);
  assert.equal(steps[0].scale, 1);
  assert.ok(steps.every((s) => s.width >= MIN_WIDTH));
  const small = planPicture({ kind: 'jpeg', width: 900 });
  assert.ok(small.every((s) => s.width >= MIN_WIDTH));
});

test('planPicture: transparent PNGs never become JPGs', () => {
  assert.equal(planPicture({ kind: 'png', hasAlpha: true, width: 1000 }).some((s) => s.format === 'jpeg'), false);
  assert.equal(planPicture({ kind: 'png', hasAlpha: false, width: 1000 }).at(-1).format, 'jpeg');
});

test('uniqueName: adds (small), then (2), and never picks a taken name', () => {
  const d = path.join('d');
  const taken = new Set([path.join(d, 'Brochure (small).jpg'), path.join(d, 'Brochure (small) (2).jpg')]);
  assert.equal(uniqueName(d, 'Brochure', '.jpg', (p) => taken.has(p)), path.join(d, 'Brochure (small) (3).jpg'));
  assert.equal(uniqueName(d, 'Brochure', '.jpg', () => false), path.join(d, 'Brochure (small).jpg'));
});

test('shrinkPicture: a big photo lands under the aim, original untouched', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Photo.jpg');
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#777', noise: { type: 'gaussian', mean: 128, sigma: 60 } } })
    .jpeg({ quality: 100 }).toFile(source);
  const before = hash(source);
  const aimBytes = Math.round(fs.statSync(source).size / 3);
  const result = await shrinkPicture({ source, aimBytes });
  assert.equal(result.status, 'done');
  assert.ok(result.bytes <= aimBytes);
  const dest = saveSmallCopy(source, result.buffer, '.jpg');
  assert.equal(path.basename(dest), 'Photo (small).jpg');
  assert.ok(fs.statSync(dest).size <= aimBytes);
  assert.equal(hash(source), before);
  // A second go never overwrites.
  const again = saveSmallCopy(source, result.buffer, '.jpg');
  assert.equal(path.basename(again), 'Photo (small) (2).jpg');
});

test('shrinkPicture: a file that already fits is left alone', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Tiny.png');
  await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toFile(source);
  const result = await shrinkPicture({ source, aimBytes: 7 * MB });
  assert.equal(result.status, 'fits');
});

test('shrinkPicture: says so when nothing gets small enough, and writes nothing', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Hard.jpg');
  await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#777', noise: { type: 'gaussian', mean: 128, sigma: 60 } } })
    .jpeg({ quality: 100 }).toFile(source);
  const result = await shrinkPicture({ source, aimBytes: 1000 });
  assert.equal(result.status, 'floor');
  assert.deepEqual(fs.readdirSync(dir), ['Hard.jpg']);
});

test('shrinkPicture: a damaged file gives a plain message, not a crash', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Broken.jpg');
  fs.writeFileSync(source, Buffer.alloc(9 * MB, 1));
  await assert.rejects(shrinkPicture({ source, aimBytes: MB }), /damaged or locked/);
});

test('isMadeBySendSmall: only the copies this app wrote, so the watcher leaves them alone', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Pic.png');
  await sharp({ create: { width: 5, height: 5, channels: 3, background: '#fff' } }).png().toFile(source);
  const dest = saveSmallCopy(source, await sharp(source).png().toBuffer(), '.png');
  assert.equal(isMadeBySendSmall(dest), true);
  assert.equal(isMadeBySendSmall(path.join(dir, 'Someone else (small).png')), false);
});
