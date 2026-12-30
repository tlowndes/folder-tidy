'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { readText } = require('../lib/contentmatch');
const { matchesWords, matchRule, ruleMismatch, describeConditions } = require('../lib/rules');

// Builds a tiny zip with one stored or deflated entry, as Word does for document.xml.
function makeZip(name, content, deflate) {
  const data = deflate ? zlib.deflateRawSync(content) : Buffer.from(content);
  const nameBuf = Buffer.from(name);
  const method = deflate ? 8 : 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(content.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdStart = local.length + nameBuf.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  return Buffer.concat([local, nameBuf, data, cd, nameBuf, eocd]);
}

test('matches any or all words, ignoring case', () => {
  assert.equal(matchesWords('Your INVOICE is ready', ['invoice', 'receipt'], 'any'), true);
  assert.equal(matchesWords('Your invoice is ready', ['invoice', 'receipt'], 'all'), false);
  assert.equal(matchesWords('receipt and invoice', ['invoice', 'receipt'], 'all'), true);
  assert.equal(matchesWords('anything', [], 'any'), true);
});

test('reads plain text and Word files, stored or compressed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-text-'));
  const txt = path.join(dir, 'note.txt');
  fs.writeFileSync(txt, 'VAT number on this one');
  assert.equal(readText(txt), 'VAT number on this one');

  const xml = '<w:document><w:p><w:r><w:t>Invoice &amp; receipt</w:t></w:r></w:p></w:document>';
  for (const deflate of [false, true]) {
    const docx = path.join(dir, `doc-${deflate}.docx`);
    fs.writeFileSync(docx, makeZip('word/document.xml', xml, deflate));
    assert.match(readText(docx), /Invoice & receipt/);
  }
  assert.equal(readText(path.join(dir, 'photo.jpg')), '');
});

test('a content rule only matches files whose text has the words', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-rule-'));
  const file = path.join(dir, 'scan.txt');
  fs.writeFileSync(file, 'Total due: £40, invoice 22');
  const rule = { id: 'fin', name: 'Finance', enabled: true, extensions: ['.txt'], contentWords: ['invoice'], contentMode: 'any', destination: 'D:\\Finance' };
  const getText = () => fs.readFileSync(file, 'utf8');
  assert.equal(matchRule('scan.txt', [rule], { getText }), rule);
  assert.equal(ruleMismatch({ ...rule, contentWords: ['receipt'] }, 'scan.txt', { getText }), 'content');
  assert.equal(describeConditions(rule), 'text has any of "invoice"');
});
