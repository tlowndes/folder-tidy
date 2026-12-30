'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { textsFor } = require('../lib/contentmatch');
const { planFile } = require('../lib/organiser');

const SAMPLE = path.join(__dirname, 'fixtures', 'sample.pdf');

test('a PDF is read for words, and a rule can sort it on them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-pdf-'));
  const file = path.join(dir, 'scan.pdf');
  fs.copyFileSync(SAMPLE, file);
  const rules = [{ id: 'fin', name: 'Finance', enabled: true, extensions: ['.pdf'], contentWords: ['solar cell'], contentMode: 'any', destination: path.join(dir, 'Finance') }];
  const texts = await textsFor([file], rules);
  assert.match(texts.get(file), /solar cell/);
  const plan = planFile(file, rules, [], texts);
  assert.equal(plan.destDir, path.join(dir, 'Finance'));
});

test('a PDF that is not a real PDF gives no text and no match', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-pdf-bad-'));
  const file = path.join(dir, 'broken.pdf');
  fs.writeFileSync(file, 'not a pdf');
  const rules = [{ id: 'fin', name: 'Finance', enabled: true, extensions: ['.pdf'], contentWords: ['invoice'], destination: path.join(dir, 'Finance') }];
  const texts = await textsFor([file], rules);
  assert.equal(texts.get(file), '');
  assert.equal(planFile(file, rules, [], texts), null);
});
