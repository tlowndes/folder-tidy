'use strict';

const fs = require('fs');
const path = require('path');
const { hashFile } = require('./clutter');
const { isProtectedPath, isSystemFile, isPartialDownload, isIgnored } = require('./safety');

// Finds files with identical content inside the folders, subfolders included (to a set depth).
// Nothing is moved or deleted here. Each group lists its copies, newest first, so the
// user picks which one to keep.

const MAX_HASH_BYTES = 2 * 1024 * 1024 * 1024;

function listDeep(folders, maxDepth, ignored) {
  const files = [];
  const seen = new Set();
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (isProtectedPath(file)) continue;
      if (entry.isDirectory() && depth < maxDepth) {
        walk(file, depth + 1);
      } else if (entry.isFile() && !entry.isSymbolicLink()) {
        if (isSystemFile(entry.name) || isPartialDownload(entry.name) || isIgnored(file, ignored)) continue;
        const key = path.resolve(file).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          const stat = fs.statSync(file);
          files.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
        } catch {
          // Gone since it was listed.
        }
      }
    }
  };
  for (const folder of folders) walk(folder, 0);
  return files;
}

// Returns groups of identical files: [{ size, copies: [{ file, size, mtimeMs }] }],
// biggest waste first. Copies are sorted newest first.
function findDuplicates(folders, { ignored = [], maxDepth = 3 } = {}) {
  const bySize = new Map();
  for (const f of listDeep(folders, maxDepth, ignored)) {
    if (f.size === 0 || f.size > MAX_HASH_BYTES) continue;
    if (!bySize.has(f.size)) bySize.set(f.size, []);
    bySize.get(f.size).push(f);
  }
  const groups = [];
  for (const [size, files] of bySize) {
    if (files.length < 2) continue;
    const byHash = new Map();
    for (const f of files) {
      let hash;
      try {
        hash = hashFile(f.file);
      } catch {
        continue;
      }
      if (!byHash.has(hash)) byHash.set(hash, []);
      byHash.get(hash).push(f);
    }
    for (const copies of byHash.values()) {
      if (copies.length > 1) {
        groups.push({ size, copies: copies.sort((a, b) => b.mtimeMs - a.mtimeMs) });
      }
    }
  }
  return groups.sort((a, b) => b.size * (b.copies.length - 1) - a.size * (a.copies.length - 1));
}

module.exports = { findDuplicates };
