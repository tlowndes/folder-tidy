'use strict';

// Send small for PDFs. Shrinks the JPEG photos inside a PDF to 150 dpi, then 110 dpi,
// and stops at the first step that fits. Uses pdf-lib (MIT) and sharp, so there's no
// new licence. Only plain JPEG photos are changed. PNG, CMYK and transparent images are
// left alone, and the message says so when they are what keeps the file big.
// The original is only read.

const zlib = require('zlib');
const { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFArray, PDFDict, PDFRef } = require('pdf-lib');
const sharp = require('sharp');
const { ShrinkError } = require('./shrink');

const DPI_STEPS = [150, 110];
const JPEG_QUALITY = 80;

const isPdf = (file) => /\.pdf$/i.test(file);

// Reads the operators of a page's content that place pictures, and works out how big each
// one is on the page. Returns { name: [{ wPt, hPt }] }. Pictures inside forms are not followed.
function placements(text) {
  const tokens = text.match(/\/[^\s/[\]()<>{}]*|\((?:\\.|[^\\)])*\)|<[^>]*>|\[|\]|[^\s/[\]()<>{}]+/g) || [];
  const stack = [];
  const gstate = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const found = {};
  const mul = (m, c) => [
    m[0] * c[0] + m[1] * c[2], m[0] * c[1] + m[1] * c[3],
    m[2] * c[0] + m[3] * c[2], m[2] * c[1] + m[3] * c[3],
    m[4] * c[0] + m[5] * c[2] + c[4], m[4] * c[1] + m[5] * c[3] + c[5],
  ];
  for (const t of tokens) {
    if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) { stack.push(Number(t)); continue; }
    if (t.startsWith('/')) { stack.push(t.slice(1)); continue; }
    if (t === 'q') { gstate.push(ctm); }
    else if (t === 'Q') { ctm = gstate.pop() || [1, 0, 0, 1, 0, 0]; }
    else if (t === 'cm' && stack.length >= 6) { ctm = mul(stack.slice(-6), ctm); }
    else if (t === 'Do' && typeof stack[stack.length - 1] === 'string') {
      const name = stack[stack.length - 1];
      const wPt = Math.hypot(ctm[0], ctm[1]);
      const hPt = Math.hypot(ctm[2], ctm[3]);
      (found[name] = found[name] || []).push({ wPt, hPt });
    }
    // Any other operator ends its operands.
    stack.length = 0;
  }
  return found;
}

// The text of a page's content streams, with Flate decoded.
function contentText(ctx, contents) {
  if (!contents) return '';
  const looked = ctx.lookup(contents);
  const refs = looked instanceof PDFArray ? looked.asArray() : [contents];
  return refs.map((r) => {
    const s = ctx.lookup(r);
    if (!(s instanceof PDFRawStream)) return '';
    let bytes = Buffer.from(s.contents);
    if ((s.dict.get(PDFName.of('Filter'))?.toString() || '').includes('FlateDecode')) {
      try { bytes = zlib.inflateSync(bytes); } catch (e) { return ''; }
    }
    return bytes.toString('latin1');
  }).join('\n');
}

// Makes one attempt at a dpi. Returns { buffer, shrunk, skipped } where skipped counts bytes
// of pictures it didn't touch.
async function shrinkAtDpi(sourceBytes, dpi) {
  const doc = await PDFDocument.load(sourceBytes);
  const ctx = doc.context;
  const shrunk = { count: 0, before: 0, after: 0 };
  const skipped = { count: 0, bytes: 0 };
  // Old image object (by number) -> its replacement, so a picture used on several pages changes once.
  const replaced = new Map();

  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    const xobjects = resources?.lookup(PDFName.of('XObject'), PDFDict);
    if (!xobjects) continue;
    const text = contentText(ctx, page.node.Contents());
    const place = placements(text);

    for (const [key, ref] of xobjects.entries()) {
      const name = key.decodeText();
      if (!(ref instanceof PDFRef)) continue;
      if (replaced.has(ref.tag)) { xobjects.set(key, replaced.get(ref.tag)); continue; }
      const stream = ctx.lookup(ref);
      if (!(stream instanceof PDFRawStream)) continue;
      const d = stream.dict;
      if (d.get(PDFName.of('Subtype'))?.toString() !== '/Image') continue;
      const filter = d.get(PDFName.of('Filter'))?.toString() || '';
      const cs = d.get(PDFName.of('ColorSpace'))?.toString() || '';
      const plain = filter.includes('DCTDecode') && !d.get(PDFName.of('SMask')) && /DeviceRGB|DeviceGray/.test(cs);
      if (!plain) { skipped.count += 1; skipped.bytes += stream.contents.length; continue; }

      const placed = place[name] || [];
      if (placed.length === 0) { skipped.count += 1; skipped.bytes += stream.contents.length; continue; }
      // Keep enough pixels for the biggest place the picture appears at.
      const needWidth = Math.max(...placed.map((p) => (p.wPt / 72) * dpi));
      const contentsIn = stream.contents;
      const meta = await sharp(contentsIn, { failOn: 'error' }).metadata();
      if (meta.width <= needWidth) { skipped.count += 1; skipped.bytes += contentsIn.length; continue; }
      const out = await sharp(contentsIn, { failOn: 'error' }).resize({ width: Math.round(needWidth) })
        .jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
      if (out.length >= contentsIn.length) { skipped.count += 1; skipped.bytes += contentsIn.length; continue; }
      const outMeta = await sharp(out).metadata();
      const newDict = ctx.obj({
        Type: PDFName.of('XObject'),
        Subtype: PDFName.of('Image'),
        Width: PDFNumber.of(outMeta.width),
        Height: PDFNumber.of(outMeta.height),
        ColorSpace: PDFName.of(/DeviceGray/.test(cs) ? 'DeviceGray' : 'DeviceRGB'),
        BitsPerComponent: PDFNumber.of(8),
        Filter: PDFName.of('DCTDecode'),
        Length: PDFNumber.of(out.length),
      });
      const newRef = ctx.register(ctx.stream(out, newDict));
      replaced.set(ref.tag, newRef);
      xobjects.set(key, newRef);
      ctx.delete(ref);
      shrunk.count += 1;
      shrunk.before += contentsIn.length;
      shrunk.after += out.length;
    }
  }
  const buffer = Buffer.from(await doc.save());
  return { buffer, shrunk, skipped };
}

// Returns { status: 'fits' | 'done' | 'floor', ... }. 'floor' writes nothing.
async function shrinkPdf({ source, aimBytes, fs = require('fs') }) {
  const originalBytes = fs.statSync(source).size;
  if (originalBytes <= aimBytes) return { status: 'fits', originalBytes };
  const bytes = fs.readFileSync(source);
  let lastSkipped = null;
  let best = null;
  for (const dpi of DPI_STEPS) {
    let attempt;
    try {
      attempt = await shrinkAtDpi(bytes, dpi);
    } catch (err) {
      if (/encrypted/i.test(err.message)) throw new ShrinkError("This PDF is password-protected, so it can't be shrunk.");
      throw new ShrinkError("This PDF looks damaged, so it can't be shrunk.");
    }
    lastSkipped = attempt.skipped;
    if (!best || attempt.buffer.length < best.buffer.length) best = { ...attempt, dpi };
    if (attempt.buffer.length <= aimBytes) {
      return { status: 'done', originalBytes, bytes: attempt.buffer.length, buffer: attempt.buffer, dpi, skipped: attempt.skipped };
    }
  }
  return { status: 'floor', originalBytes, bestBytes: best ? best.buffer.length : null, skipped: lastSkipped };
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// What to say when even 110 dpi doesn't fit. If most of what's left is pictures this
// module leaves alone, say so plainly.
function floorMessage(bestBytes, skipped) {
  const left = skipped && bestBytes && skipped.bytes >= bestBytes / 2
    ? ` Most of what's left is ${skipped.count} picture${skipped.count === 1 ? '' : 's'} Send small can't shrink yet (PNG, CMYK or with transparency), ${mb(skipped.bytes)} of ${mb(bestBytes)}.`
    : '';
  return `The best I can do is ${mb(bestBytes)}.${left} Send a link instead.`;
}

module.exports = { isPdf, placements, shrinkAtDpi, shrinkPdf, floorMessage, DPI_STEPS };
