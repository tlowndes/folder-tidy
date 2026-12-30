'use strict';

const fs = require('fs');
const path = require('path');
const { isProtectedPath, isSystemFile, isPartialDownload, isIgnored } = require('./safety');

// Big files sitting in a folder (Downloads by default) that haven't changed for a while.
// Only the top level is looked at. Age is the date modified, because Windows doesn't keep
// a reliable "last opened" date. Nothing is moved here.

const DAY = 24 * 60 * 60 * 1000;

function findBigOld(folder, { minBytes = 100 * 1024 * 1024, olderThanDays = 180, ignored = [], now = Date.now() } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    const file = path.join(folder, entry.name);
    if (!entry.isFile() || isProtectedPath(file) || isSystemFile(entry.name) || isPartialDownload(entry.name) || isIgnored(file, ignored)) continue;
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (stat.size < minBytes) continue;
    const days = Math.floor((now - stat.mtimeMs) / DAY);
    if (days < olderThanDays) continue;
    found.push({ file, size: stat.size, mtimeMs: stat.mtimeMs, days });
  }
  return found.sort((a, b) => b.size - a.size);
}

module.exports = { findBigOld };
