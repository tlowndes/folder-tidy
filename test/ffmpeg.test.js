'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');

const { FFMPEG_BUILD, sha256File, installFromZip } = require('../lib/ffmpeg');

const TEST_ROOT = path.join(__dirname, '..', 'tmp-tests-ffmpeg');
after(() => fs.rmSync(TEST_ROOT, { recursive: true, force: true }));
function tempDir() {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TEST_ROOT, 'run-'));
}

function makeZip(zipPath, entries) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(zipPath);
    const zip = archiver('zip');
    out.on('close', resolve);
    zip.on('error', reject);
    zip.pipe(out);
    for (const [name, data] of Object.entries(entries)) zip.append(data, { name });
    zip.finalize();
  });
}

test('the pinned build is a 64-character SHA-256 for the Windows ffmpeg.exe', () => {
  assert.match(FFMPEG_BUILD.sha256, /^[0-9a-f]{64}$/);
  assert.equal(FFMPEG_BUILD.entry, 'ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
});

test('installFromZip: a download that does not match its checksum is thrown away', async () => {
  const dir = tempDir();
  const zipPath = path.join(dir, 'ffmpeg.zip');
  await makeZip(zipPath, { [FFMPEG_BUILD.entry]: 'MZ fake' });
  const installDir = path.join(dir, 'install');
  await assert.rejects(installFromZip(zipPath, installDir), /didn't match its checksum/);
  assert.equal(fs.existsSync(path.join(installDir, 'ffmpeg.exe')), false);
});

test('installFromZip: a matching download puts ffmpeg.exe in place', async () => {
  const dir = tempDir();
  const zipPath = path.join(dir, 'ffmpeg.zip');
  await makeZip(zipPath, { [FFMPEG_BUILD.entry]: 'MZ fake', 'other/readme.txt': 'hello' });
  const sha = await sha256File(zipPath);
  const installDir = path.join(dir, 'install');
  const out = await installFromZip(zipPath, installDir, sha);
  assert.equal(out, path.join(installDir, 'ffmpeg.exe'));
  assert.equal(fs.readFileSync(out, 'utf8'), 'MZ fake');
  assert.equal(fs.existsSync(path.join(installDir, 'ffmpeg.exe.part')), false);
});
