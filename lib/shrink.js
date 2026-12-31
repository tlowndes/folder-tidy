'use strict';

// Send small: makes a smaller copy of a file beside the original.
// The original is only ever read. The picking of steps (planPicture, uniqueName)
// is pure, so it can be tested without real files.

const fs = require('fs');
const path = require('path');

const MB = 1024 * 1024;
// Email adds about a third to an attachment, so a 10 MB limit aims for 7 MB.
const SIZES = {
  email: { label: 'Email, 10 MB', aimBytes: 7 * MB, note: '7 MB, which fits a 10 MB email' },
  small: { label: 'Small, 5 MB', aimBytes: 5 * MB, note: '5 MB' },
};
// Below this width a photo starts to look bad, so stop and say so.
const MIN_WIDTH = 800;

const PICTURE_KINDS = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp' };

function kindOf(file) {
  return PICTURE_KINDS[path.extname(file).toLowerCase()] || null;
}

// Aim for the chosen size, or a custom number of MB.
function aimFor(choice, customMb) {
  if (SIZES[choice]) return SIZES[choice].aimBytes;
  const mb = Number(customMb);
  if (!Number.isFinite(mb) || mb <= 0) throw new Error('Pick a size above zero.');
  return Math.round(mb * MB);
}

// Steps in order, least damage first. Each one is tried only if the last one missed.
// Returns plain objects so the order can be checked in a test.
function planPicture({ kind, hasAlpha, width }) {
  if (kind === 'jpeg' || kind === 'webp') {
    const steps = [
      { quality: 85, scale: 1 },
      { quality: 75, scale: 1 },
      { quality: 75, scale: 0.75 },
      { quality: 65, scale: 0.75 },
      { quality: 60, scale: 0.6 },
    ];
    return steps
      .map((s) => ({ ...s, format: kind, width: Math.round(width * s.scale) }))
      .filter((s) => s.width >= MIN_WIDTH || s.scale === 1);
  }
  if (kind === 'png') {
    const steps = [
      { format: 'png', colours: null },
      { format: 'png', colours: 128 },
      { format: 'png', colours: 64 },
    ];
    // A see-through picture can't become a JPG without losing its background.
    if (!hasAlpha) steps.push({ format: 'jpeg', quality: 80, scale: 1 });
    return steps.map((s) => ({ scale: 1, width, ...s }));
  }
  return [];
}

// name.ext -> name (small).ext, then name (small) (2).ext, and so on. Never overwrites.
function uniqueName(dir, base, ext, exists = fs.existsSync) {
  let candidate = path.join(dir, `${base} (small)${ext}`);
  let n = 2;
  while (exists(candidate)) {
    candidate = path.join(dir, `${base} (small) (${n})${ext}`);
    n += 1;
  }
  return candidate;
}

class ShrinkError extends Error {}

// Copies made this session. The watcher leaves these alone, so your own rules
// don't tidy a small copy away from beside its original.
const madeHere = new Set();
const isMadeBySendSmall = (file) => madeHere.has(path.resolve(file));

// Makes the small copy. Returns { status: 'fits' | 'done' | 'floor', ... }.
// 'fits' means nothing was needed; 'floor' means nothing got small enough, and no file is written.
async function shrinkPicture({ source, aimBytes, sharp = require('sharp') }) {
  const originalBytes = fs.statSync(source).size;
  if (originalBytes <= aimBytes) return { status: 'fits', originalBytes };

  let meta;
  try {
    meta = await sharp(source, { failOn: 'error' }).metadata();
  } catch (err) {
    throw new ShrinkError("This file looks damaged or locked, so it can't be shrunk.");
  }
  const kind = meta.format === 'jpeg' || meta.format === 'png' || meta.format === 'webp' ? meta.format : null;
  if (!kind) throw new ShrinkError("Only pictures (JPG, PNG, WebP) can be shrunk here for now.");

  const attempts = planPicture({ kind, hasAlpha: Boolean(meta.hasAlpha), width: meta.width });
  let best = null;
  for (const step of attempts) {
    const buf = await render(sharp, source, step);
    if (!best || buf.length < best.length) best = buf;
    if (buf.length <= aimBytes) {
      return { status: 'done', originalBytes, bytes: buf.length, buffer: buf, format: step.format, width: step.width || meta.width, height: null };
    }
  }
  return { status: 'floor', originalBytes, bestBytes: best ? best.length : null };
}

async function render(sharp, source, step) {
  // rotate() applies the photo's rotation first. Without withMetadata(), sharp drops
  // the location and other tags; keepIccProfile keeps the colour profile so colours match.
  let img = sharp(source, { failOn: 'error' }).rotate().keepIccProfile();
  if (step.width) img = img.resize({ width: step.width });
  if (step.format === 'jpeg') {
    img = img.flatten({ background: '#ffffff' }).jpeg({ quality: step.quality, mozjpeg: true });
  } else if (step.format === 'webp') {
    img = img.webp({ quality: step.quality });
  } else {
    img = img.png(step.colours ? { palette: true, colours: step.colours, compressionLevel: 9 } : { compressionLevel: 9 });
  }
  return img.toBuffer();
}

// Writes the small copy beside the original, with a name that doesn't exist yet.
function saveSmallCopy(source, buffer, ext) {
  const dir = path.dirname(source);
  const base = path.basename(source, path.extname(source));
  const dest = uniqueName(dir, base, ext);
  fs.writeFileSync(dest, buffer, { flag: 'wx' });
  madeHere.add(path.resolve(dest));
  return dest;
}

module.exports = { SIZES, MIN_WIDTH, MB, kindOf, aimFor, planPicture, uniqueName, shrinkPicture, saveSmallCopy, isMadeBySendSmall, ShrinkError };
