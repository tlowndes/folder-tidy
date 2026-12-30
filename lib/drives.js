'use strict';

const { execFile } = require('child_process');

// Finds plugged-in USB drives (removable disks) through PowerShell. Windows only; elsewhere
// it finds none. Drives are only previewed, never tidied automatically.

function powershell(command, run = execFile) {
  return new Promise((resolve, reject) => {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 30 * 1000 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout));
    });
  });
}

// Turns PowerShell output such as "E:" into roots such as "E:\".
function parseDrives(output) {
  return String(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[A-Za-z]:$/.test(line))
    .map((letter) => `${letter}\\`);
}

// DriveType 2 is removable, which covers USB sticks and external drives.
async function listRemovableDrives({ platform = process.platform, run } = {}) {
  if (platform !== 'win32') return [];
  try {
    const out = await powershell("Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' | ForEach-Object { $_.DeviceID }", run);
    return parseDrives(out);
  } catch {
    return [];
  }
}

// Drives in `now` that were not in `before`.
function newDrives(before, now) {
  return now.filter((drive) => !before.includes(drive));
}

module.exports = { listRemovableDrives, parseDrives, newDrives };
