'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

// Reads and empties the Recycle Bin (Trash on macOS). Windows goes through PowerShell,
// macOS reads ~/.Trash and empties it through Finder. Elsewhere it reports as unavailable.

function run(cmd, args, runner = execFile) {
  return new Promise((resolve, reject) => {
    runner(cmd, args, { windowsHide: true, timeout: 60 * 1000 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout).trim());
    });
  });
}

// Returns { available, count, size }.
async function recycleBinInfo({ platform = process.platform, run: runner, home = os.homedir() } = {}) {
  if (platform === 'darwin') return trashInfo({ home, runner });
  if (platform !== 'win32') return { available: false, count: 0, size: 0 };
  try {
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$b=(New-Object -ComObject Shell.Application).NameSpace(10);$n=0;$t=0;foreach($i in $b.Items()){$n++;$t+=$i.Size};"$n $t"'], runner);
    const [count, size] = out.split(/\s+/).map(Number);
    return { available: true, count: count || 0, size: size || 0 };
  } catch {
    return { available: false, count: 0, size: 0 };
  }
}

// macOS: the count is the top-level items in ~/.Trash, the size comes from du (in KB).
async function trashInfo({ home, runner }) {
  const trash = path.join(home, '.Trash');
  try {
    const count = (await fs.promises.readdir(trash)).length;
    const out = await run('du', ['-sk', trash], runner);
    const kb = Number(out.split(/\s+/)[0]) || 0;
    return { available: true, count, size: kb * 1024 };
  } catch {
    return { available: false, count: 0, size: 0 };
  }
}

// Empties it for good. Returns { ok }.
async function emptyRecycleBin({ platform = process.platform, run: runner } = {}) {
  if (platform === 'darwin') {
    try {
      await run('osascript', ['-e', 'tell application "Finder" to empty trash'], runner);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  }
  if (platform !== 'win32') return { ok: false, message: 'Only works on Windows and macOS' };
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue'], runner);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

module.exports = { recycleBinInfo, emptyRecycleBin };
