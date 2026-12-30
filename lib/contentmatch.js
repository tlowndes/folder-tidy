'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { contentWordsOf, typeMatches } = require('./rules');

// Reads the text out of a file so a rule can match words inside it.
// Covers plain text, Word (.docx) and PDF. Plain text and Word are read synchronously; PDFs
// need an async read, so textsFor() loads them before a check or a move looks at the rules.

const TEXT_EXTENSIONS = ['.txt', '.csv', '.md', '.log', '.json'];
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_DOCX_BYTES = 25 * 1024 * 1024;

function findEocd(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

// Returns the uncompressed bytes of one entry in a zip file, or null.
function zipEntry(buf, wanted) {
  const eocd = findEocd(buf);
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const loc = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (name === wanted) {
      const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
      const data = buf.subarray(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      return null;
    }
    p += 46 + nlen + elen + clen;
  }
  return null;
}

function docxText(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length > MAX_DOCX_BYTES) return '';
  const xml = zipEntry(buf, 'word/document.xml');
  if (!xml) return '';
  return xml.toString('utf8')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

// The text of a file, or '' if it can't be read or isn't a supported type.
function readText(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  try {
    if (TEXT_EXTENSIONS.includes(ext)) {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(MAX_TEXT_BYTES);
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        return buf.toString('utf8', 0, n);
      } finally {
        fs.closeSync(fd);
      }
    }
    if (ext === '.docx') return docxText(filePath);
  } catch {
    return '';
  }
  return '';
}

// A reader that only opens the file the first time it's asked, and remembers the answer.
function lazyText(filePath) {
  let cached = null;
  return () => {
    if (cached === null) cached = readText(filePath);
    return cached;
  };
}

const MAX_PDF_BYTES = 50 * 1024 * 1024;

// The text of a PDF, or '' if it can't be read (scanned pages have no text in them).
async function readPdf(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length > MAX_PDF_BYTES) return '';
    const pdfParse = require('pdf-parse/lib/pdf-parse.js');
    const data = await pdfParse(buf);
    return String(data.text || '');
  } catch {
    return '';
  }
}

// Reads the text of the files that an enabled content rule could look inside.
// Returns a Map of file path to text, for the sync checks to use.
async function textsFor(filePaths, rules) {
  const texts = new Map();
  for (const file of filePaths) {
    const ext = path.extname(file).toLowerCase();
    const needed = rules.some((r) => r.enabled && contentWordsOf(r).length && typeMatches(r, ext));
    if (!needed) continue;
    texts.set(file, ext === '.pdf' ? await readPdf(file) : readText(file));
  }
  return texts;
}

module.exports = { readText, lazyText, zipEntry, textsFor, TEXT_EXTENSIONS };
