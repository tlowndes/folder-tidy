'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { planVideo, parseProbe, ffmpegArgs, runVideo, isVideo, MIN_VIDEO_KBPS } = require('../lib/video');
const { MB } = require('../lib/shrink');

const TEST_ROOT = path.join(__dirname, '..', 'tmp-tests-video');
after(() => fs.rmSync(TEST_ROOT, { recursive: true, force: true }));
function tempDir() {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TEST_ROOT, 'run-'));
}

// A real ffmpeg is needed for the end-to-end test. It's skipped where none is installed.
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
let hasFfmpeg = true;
try { execFileSync(FFMPEG, ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

test('isVideo: only the video types it can shrink', () => {
  assert.equal(isVideo('Clip.MP4'), true);
  assert.equal(isVideo('clip.mov'), true);
  assert.equal(isVideo('song.mp3'), false);
});

test('planVideo: keeps the size first, then trims the rate and drops to 1080p and 720p', () => {
  const steps = planVideo({ durationSec: 60, height: 2160, aimBytes: 7 * MB });
  assert.deepEqual(steps.map((s) => s.height), [2160, 1080, 720]);
  assert.ok(steps[1].videoKbps < steps[0].videoKbps);
});

test('planVideo: a 720p source gets no up-scaling steps', () => {
  const steps = planVideo({ durationSec: 60, height: 720, aimBytes: 7 * MB });
  assert.deepEqual(steps.map((s) => s.height), [720]);
});

test('planVideo: says it won\'t fit when the rate would be too low to look right', () => {
  // A 10-minute video at 7 MB is about 90 kbps, far under the floor.
  assert.deepEqual(planVideo({ durationSec: 600, height: 1080, aimBytes: 7 * MB }), []);
  assert.ok(MIN_VIDEO_KBPS > 90);
});

test('parseProbe: reads duration and size from ffmpeg output', () => {
  const text = `  Duration: 00:01:30.50, start: 0.000000, bitrate: 5000 kb/s
    Stream #0:0[0x1](und): Video: h264 (High) (avc1), yuv420p, 1920x1080, 4900 kb/s`;
  assert.deepEqual(parseProbe(text), { durationSec: 90.5, width: 1920, height: 1080 });
  assert.equal(parseProbe('garbage'), null);
});

test('ffmpegArgs: strips metadata and writes to the given output only', () => {
  const args = ffmpegArgs({ source: 'in.mp4', out: 'out.mp4', step: { height: 720, videoKbps: 900, audioKbps: 96 } });
  assert.ok(args.includes('-map_metadata') && args[args.indexOf('-map_metadata') + 1] === '-1');
  assert.equal(args.at(-1), 'out.mp4');
  assert.ok(args.includes('scale=-2:720'));
});

test('runVideo: a video that already fits is left alone', async (t) => {
  if (!hasFfmpeg) return t.skip('ffmpeg not installed');
  const dir = tempDir();
  const source = path.join(dir, 'Small.mp4');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=2:size=320x240:rate=15', '-c:v', 'libx264', source]);
  const result = await runVideo({ source, aimBytes: 7 * MB, ffmpegPath: FFMPEG });
  assert.equal(result.status, 'fits');
});

test('runVideo: a big video lands under the aim and the original is untouched', async (t) => {
  if (!hasFfmpeg) return t.skip('ffmpeg not installed');
  const dir = tempDir();
  const source = path.join(dir, 'Clip.mp4');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=4:size=1280x720:rate=30', '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', source]);
  const before = fs.readFileSync(source);
  const aimBytes = Math.round(fs.statSync(source).size / 3);
  const progress = [];
  const result = await runVideo({ source, aimBytes, ffmpegPath: FFMPEG, onProgress: (p) => progress.push(p) });
  assert.equal(result.status, 'done');
  assert.ok(fs.statSync(result.dest).size <= aimBytes);
  assert.equal(path.basename(result.dest), 'Clip (small).mp4');
  assert.ok(progress.length > 0);
  assert.ok(fs.readFileSync(source).equals(before));
});

test('runVideo: cancelling leaves no half-made file behind', async (t) => {
  if (!hasFfmpeg) return t.skip('ffmpeg not installed');
  const dir = tempDir();
  const source = path.join(dir, 'Long.mp4');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=20:size=1280x720:rate=30', '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', source]);
  const controller = new AbortController();
  const aimBytes = Math.round(fs.statSync(source).size / 4);
  const run = runVideo({ source, aimBytes, ffmpegPath: FFMPEG, signal: controller.signal, onProgress: () => controller.abort() });
  const result = await run;
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(fs.readdirSync(dir), ['Long.mp4']);
});
