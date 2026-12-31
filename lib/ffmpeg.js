'use strict';

// Gets ffmpeg for Send small's video. Only runs after the user says yes.
// The download comes from a pinned, versioned build on the GyanD/codexffmpeg
// GitHub mirror, and the file must match the SHA-256 below before anything is kept.
// The hash is the one gyan.dev publishes for the same build.

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const yauzl = require('yauzl');

const FFMPEG_BUILD = {
  version: '9.1',
  url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
  sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
  sizeBytes: 119467219,
  entry: 'ffmpeg-9.1-essentials_build/bin/ffmpeg.exe',
};

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (c) => hash.update(c))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

// Follows GitHub's redirects to the file itself. Reports progress from 0 to 1.
function download(url, dest, onProgress = () => {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(new URL(res.headers.location, url).href, dest, onProgress, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed (${res.statusCode}).`)); }
      const total = Number(res.headers['content-length']) || FFMPEG_BUILD.sizeBytes;
      let got = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (c) => { got += c.length; onProgress(Math.min(1, got / total)); });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(dest)));
      out.on('error', reject);
      res.on('error', reject);
    }).on('error', reject);
  });
}

// Pulls one file out of the zip, without extracting anything else.
function extractEntry(zipPath, entryName, destPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      let found = false;
      zip.readEntry();
      zip.on('entry', (entry) => {
        if (entry.fileName !== entryName) return zip.readEntry();
        found = true;
        zip.openReadStream(entry, (e, stream) => {
          if (e) { zip.close(); return reject(e); }
          const out = fs.createWriteStream(destPath);
          stream.pipe(out);
          out.on('finish', () => { zip.close(); resolve(destPath); });
          out.on('error', reject);
        });
      });
      zip.on('end', () => { if (!found) reject(new Error(`${entryName} isn't in this download.`)); });
      zip.on('error', reject);
    });
  });
}

// Checks the zip, then puts ffmpeg.exe in dir. Nothing is kept if the check fails.
async function installFromZip(zipPath, dir, expectedSha = FFMPEG_BUILD.sha256) {
  const actual = await sha256File(zipPath);
  if (actual !== expectedSha) throw new Error("The ffmpeg download didn't match its checksum, so it was thrown away.");
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'ffmpeg.exe.part');
  await extractEntry(zipPath, FFMPEG_BUILD.entry, tmp);
  const final = path.join(dir, 'ffmpeg.exe');
  fs.renameSync(tmp, final);
  return final;
}

// Downloads, checks and installs ffmpeg in dir. Returns the path to ffmpeg.exe.
async function installFfmpeg(dir, onProgress) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-dl-'));
  const zipPath = path.join(tmpDir, 'ffmpeg.zip');
  try {
    await download(FFMPEG_BUILD.url, zipPath, onProgress);
    return await installFromZip(zipPath, dir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { FFMPEG_BUILD, sha256File, installFromZip, installFfmpeg };
