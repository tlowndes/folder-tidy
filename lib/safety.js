'use strict';

const os = require('os');
const path = require('path');

// Partial downloads are left alone until the browser renames them.
const PARTIAL_EXTENSIONS = ['.crdownload', '.part', '.tmp'];

// Windows puts these junctions inside Documents (macOS has none). They point at other folders, and
// watching them fails with EPERM, so they are skipped.
const WINDOWS_JUNCTIONS = ['my music', 'my pictures', 'my videos'];

// Folder names that are never touched, even inside a watched folder.
function isProtectedSegment(segment) {
  const lower = segment.toLowerCase();
  return segment.startsWith('@') || segment.startsWith('.') || WINDOWS_JUNCTIONS.includes(lower);
}

// Locations that are never touched, per system. Windows paths are checked with Windows rules,
// macOS and Linux paths with POSIX rules.
function blockedRoots(pathApi, home) {
  if (pathApi.sep === '\\') {
    return [
      `${home}\\appdata`,
      `${home}\\onedrive`,
      `${home}\\proton drive`,
      'c:\\windows',
      'c:\\program files',
      'c:\\program files (x86)',
    ];
  }
  return [
    pathApi.join(home, 'Library'),   // app data, caches, iCloud Drive and cloud-sync folders
    pathApi.join(home, 'OneDrive'),
    '/System',
    '/Library',
    '/usr',
    '/private',
    '/Applications',
  ];
}

// True if any part of the path is protected: a "@" or "." folder, or a system/sync location.
// pathApi and home can be swapped in tests, so Windows or macOS paths can be checked on any system.
function isProtectedPath(filePath, { pathApi = path, home: homeDir = os.homedir() } = {}) {
  const normalised = pathApi.resolve(filePath).toLowerCase();
  const home = (homeDir || '').toLowerCase();
  const roots = blockedRoots(pathApi, home).filter((r) => r.length > 0).map((r) => r.toLowerCase());
  if (roots.some((root) => normalised === root || normalised.startsWith(root + pathApi.sep))) {
    return true;
  }
  return pathApi.resolve(filePath).split(pathApi.sep).some(isProtectedSegment);
}

// Files Windows and Office keep next to your own: never moved, whatever the rules say.
const SYSTEM_FILES = ['desktop.ini', 'thumbs.db', '.ds_store'];
function isSystemFile(fileName) {
  const lower = fileName.toLowerCase();
  return SYSTEM_FILES.includes(lower) || lower.startsWith('~$');
}

function isPartialDownload(fileName) {
  return PARTIAL_EXTENSIONS.includes(path.extname(fileName).toLowerCase());
}

// True if the file sits straight inside one of the folders, not in a subfolder.
// Subfolders are the user's own (project folders, sorted folders), so they are never tidied.
function isTopLevel(filePath, folders) {
  const dir = path.resolve(path.dirname(filePath)).toLowerCase();
  return folders.some((f) => path.resolve(f).toLowerCase() === dir);
}

// True if the user asked Folder Tidy to leave this exact file alone.
function isIgnored(filePath, ignored = []) {
  const key = path.resolve(filePath).toLowerCase();
  return ignored.some((p) => path.resolve(p).toLowerCase() === key);
}

module.exports = { isProtectedPath, isSystemFile, isPartialDownload, isTopLevel, isIgnored };
