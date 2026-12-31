'use strict';

// Send small for video. The steps are planned by planVideo (pure, tested without
// real files). runVideo runs ffmpeg, reports progress and can be cancelled.
// A cancelled or failed job leaves no half-made file behind.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { saveSmallCopy, MB } = require('./shrink');

const VIDEO_KINDS = ['.mp4', '.mov', '.m4v', '.mkv', '.webm'];
const AUDIO_KBPS = 96;
// Below this, 720p video looks too poor to be worth sending. Say so instead.
const MIN_VIDEO_KBPS = 300;

const isVideo = (file) => VIDEO_KINDS.includes(path.extname(file).toLowerCase());

// Steps, least damage first: keep the size and lower the rate, then 1080p, then 720p.
// Returns [] if even 720p at the lowest acceptable rate can't fit.
function planVideo({ durationSec, height, aimBytes, audioKbps = AUDIO_KBPS }) {
  if (!(durationSec > 0)) return [];
  const totalKbps = (aimBytes * 8) / 1000 / durationSec;
  const videoKbps = Math.floor(totalKbps - audioKbps);
  if (videoKbps < MIN_VIDEO_KBPS) return [];
  // Source size first, then 1080p and 720p if the source is bigger. Each later step
  // also trims the rate a little, so a step that overshoots gets a real second try.
  const heights = [...new Set([height, 1080, 720].filter((h) => h <= height))];
  const steps = heights.map((h, i) => ({
    height: h,
    videoKbps: Math.floor(videoKbps * (1 - 0.05 * i)),
    audioKbps,
  }));
  if (steps.some((s) => s.videoKbps < MIN_VIDEO_KBPS)) steps.length = steps.findIndex((s) => s.videoKbps < MIN_VIDEO_KBPS);
  return steps;
}

// Reads "Duration: 00:00:04.00" and the first video "WxH" from ffmpeg's own output.
function parseProbe(text) {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const size = /Stream #\d+:\d+[^\n]*Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})/.exec(text);
  if (!d || !size) return null;
  return {
    durationSec: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    width: Number(size[1]),
    height: Number(size[2]),
  };
}

function ffmpegArgs({ source, out, step }) {
  const scale = step.height ? ['-vf', `scale=-2:${step.height}`] : [];
  return [
    '-hide_banner', '-nostdin', '-y', '-i', source,
    ...scale,
    '-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-b:v', `${step.videoKbps}k`, '-maxrate', `${Math.round(step.videoKbps * 1.2)}k`, '-bufsize', `${step.videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${step.audioKbps}k`,
    '-map_metadata', '-1', // drops location and other tags from the small copy
    '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats',
    out,
  ];
}

function probe(ffmpegPath, source) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-i', source]);
    let err = '';
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', reject);
    p.on('close', () => {
      const info = parseProbe(err);
      if (!info) reject(new Error("This video looks damaged or isn't one Send small can read."));
      else resolve(info);
    });
  });
}

// Runs the steps until one fits. Returns { status: 'done', buffer-free: dest } or
// { status: 'fits' } or { status: 'floor' } or { status: 'cancelled' }.
async function runVideo({ source, aimBytes, ffmpegPath, onProgress = () => {}, signal }) {
  const originalBytes = fs.statSync(source).size;
  if (originalBytes <= aimBytes) return { status: 'fits', originalBytes };
  const info = await probe(ffmpegPath, source);
  const steps = planVideo({ durationSec: info.durationSec, height: info.height, aimBytes });
  if (steps.length === 0) return { status: 'floor', originalBytes };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'send-small-'));
  const out = path.join(tmpDir, 'small.mp4');
  try {
    for (const step of steps) {
      const ok = await encode({ ffmpegPath, source, out, step, duration: info.durationSec, onProgress, signal });
      if (ok === 'cancelled') return { status: 'cancelled' };
      if (fs.statSync(out).size <= aimBytes) {
        const dest = saveSmallCopy(source, fs.readFileSync(out), '.mp4');
        return { status: 'done', originalBytes, bytes: fs.statSync(dest).size, dest, height: step.height };
      }
    }
    return { status: 'floor', originalBytes };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function encode({ ffmpegPath, source, out, step, duration, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return resolve('cancelled');
    const p = spawn(ffmpegPath, ffmpegArgs({ source, out, step }));
    let cancelled = false;
    const onAbort = () => { cancelled = true; p.kill(); };
    signal?.addEventListener('abort', onAbort);
    let buf = '';
    p.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const m = /^out_time_ms=(\d+)/.exec(line);
        if (m && duration > 0) onProgress(Math.min(1, Number(m[1]) / 1e6 / duration));
      }
    });
    p.stderr.resume();
    p.on('error', (err) => { signal?.removeEventListener('abort', onAbort); reject(err); });
    p.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (cancelled) { fs.rmSync(out, { force: true }); return resolve('cancelled'); }
      if (code !== 0) return reject(new Error("Couldn't shrink this video. It may be damaged."));
      resolve('ok');
    });
  });
}

module.exports = { isVideo, planVideo, parseProbe, ffmpegArgs, runVideo, MIN_VIDEO_KBPS };
