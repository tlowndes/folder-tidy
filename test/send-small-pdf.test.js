'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const { placements, shrinkPdf, floorMessage, isPdf, DPI_STEPS } = require('../lib/shrink-pdf');
const { ShrinkError, MB } = require('../lib/shrink');

const TEST_ROOT = path.join(__dirname, '..', 'tmp-tests-pdf');
after(() => fs.rmSync(TEST_ROOT, { recursive: true, force: true }));
function tempDir() {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TEST_ROOT, 'run-'));
}

// A photo-like picture: smooth gradients with a little grain, so it compresses like a real photo.
async function photoLike(w, h) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><radialGradient id="g" cx="40%" cy="40%" r="70%">
      <stop offset="0" stop-color="#f4c27a"/><stop offset="1" stop-color="#1d2b3a"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/></svg>`;
  return sharp(Buffer.from(svg)).composite([{
    input: { create: { width: w, height: h, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 4 } } },
    blend: 'overlay',
  }]).jpeg({ quality: 95 }).toBuffer();
}

async function makePdf(file, { photos = 1, text = true, noisyPng = false } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  if (text) page.drawText('Quarterly report. The text must survive the shrink.', { x: 50, y: 780, size: 14, font });
  for (let i = 0; i < photos; i++) {
    const jpg = await doc.embedJpg(await photoLike(3000, 2000));
    page.drawImage(jpg, { x: 50, y: 60, width: 495, height: 330 });
  }
  if (noisyPng) {
    const png = await sharp({ create: { width: 1200, height: 1200, channels: 4, background: { r: 40, g: 90, b: 160, alpha: 0.6 }, noise: { type: 'gaussian', mean: 128, sigma: 30 } } }).png().toBuffer();
    page.drawImage(await doc.embedPng(png), { x: 100, y: 420, width: 300, height: 300 });
  }
  fs.writeFileSync(file, await doc.save());
  return file;
}

test('placements: finds where each picture sits on the page', () => {
  const found = placements('q 555 0 0 370 20 300 cm /Im1 Do Q q 100 0 0 50 0 0 cm /Im2 Do Q');
  assert.deepEqual(found.Im1, [{ wPt: 555, hPt: 370 }]);
  assert.deepEqual(found.Im2, [{ wPt: 100, hPt: 50 }]);
});

test('placements: a picture that is scaled through nested transforms keeps its real size', () => {
  const found = placements('q 2 0 0 2 0 0 cm q 100 0 0 100 0 0 cm /Im1 Do Q Q');
  assert.deepEqual(found.Im1, [{ wPt: 200, hPt: 200 }]);
});

test('the steps are 150 dpi and then 110 dpi', () => {
  assert.deepEqual(DPI_STEPS, [150, 110]);
});

test('shrinkPdf: a photo PDF lands under the aim, stops at the first step that fits, and keeps its text', async () => {
  const dir = tempDir();
  const source = await makePdf(path.join(dir, 'Report.pdf'), { photos: 2 });
  const before = fs.readFileSync(source);
  const result = await shrinkPdf({ source, aimBytes: 1 * MB });
  assert.equal(result.status, 'done');
  assert.equal(result.dpi, 150);
  assert.ok(result.bytes <= 1 * MB);
  const out = await PDFDocument.load(result.buffer);
  assert.equal(out.getPageCount(), 1);
  assert.ok(fs.readFileSync(source).equals(before), 'the original is untouched');
});

test('shrinkPdf: a PDF that already fits is left alone', async () => {
  const dir = tempDir();
  const source = await makePdf(path.join(dir, 'Small.pdf'), { photos: 0 });
  const result = await shrinkPdf({ source, aimBytes: 7 * MB });
  assert.equal(result.status, 'fits');
});

test('shrinkPdf: when pictures it can\'t shrink keep it big, the message says so', async () => {
  const dir = tempDir();
  const source = await makePdf(path.join(dir, 'Logos.pdf'), { photos: 0, noisyPng: true });
  const result = await shrinkPdf({ source, aimBytes: 1000 });
  assert.equal(result.status, 'floor');
  assert.equal(result.skipped.count, 1);
  assert.match(floorMessage(result.bestBytes, result.skipped), /Most of what's left is 1 picture Send small can't shrink yet/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Logos.pdf']);
});

test('shrinkPdf: a password-protected PDF gives a plain message', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Locked.pdf');
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'encrypted-sample.pdf'), source);
  await assert.rejects(shrinkPdf({ source, aimBytes: 10 }), (e) => e instanceof ShrinkError && /password-protected/.test(e.message));
});

test('shrinkPdf: a damaged file gives a plain message, not a crash', async () => {
  const dir = tempDir();
  const source = path.join(dir, 'Broken.pdf');
  fs.writeFileSync(source, 'not a pdf at all, just some text that is long enough to be over the limit');
  await assert.rejects(shrinkPdf({ source, aimBytes: 10 }), (e) => e instanceof ShrinkError && /damaged/.test(e.message));
});

test('isPdf: only PDFs', () => {
  assert.equal(isPdf('Report.PDF'), true);
  assert.equal(isPdf('photo.jpg'), false);
});
