'use strict';

const fs = require('fs');
const path = require('path');
const { isProtectedPath, isSystemFile, isPartialDownload, isIgnored } = require('./safety');
const { applyPlan } = require('./organiser');

// Finds files that are versions of the same thing ("banner_v2", "banner_final",
// "banner_final USE THIS") and works out which one looks like the real one.
// Files are only grouped with others in the same folder and of the same type, so a .psd
// and the .png exported from it are never treated as rivals. Nothing is moved here.

// Where superseded versions go, next to the file that is kept.
const OLD_FOLDER = 'Old versions';

// Marks these moves in the history, as no rule made them.
const RULE_ID = 'versions';

// Folders never looked in: ones already sorted, code, and the folders InDesign and
// Illustrator make to hold the files a layout is linked to.
const SKIP_FOLDERS = [OLD_FOLDER, 'node_modules', 'Links', 'Document fonts'].map((n) => n.toLowerCase());

// Two files changed this close together can't be told apart by date.
const SAME_TIME = 2000;

// Layout files can link to pictures and clips by path, so moving one breaks the link.
const LAYOUT_TYPES = ['.indd', '.idml', '.ai', '.psd', '.psb', '.afdesign', '.afpub', '.afphoto', '.aep', '.prproj'];
const LINKABLE_TYPES = [
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.tif', '.tiff', '.bmp', '.svg', '.eps', '.pdf', '.ai', '.psd', '.psb',
  '.mp4', '.mov', '.avi', '.wav', '.mp3',
];

// The bits people add to the end of a name. `strong` ones mean "this is a version" on their
// own. The others are too common ("holiday (3).jpg", "logo new.png") and only count when
// another file in the group has a strong one. `rank` is how much the word claims to be final.
const MARKERS = [
  { re: /\bv(?:er(?:sion)?)?\s?(\d{1,3}(?:\.\d{1,3})?)$/i, strong: true, rank: 1, number: true },
  { re: /\br(?:ev)?\s?(\d{1,2})$/i, strong: true, rank: 1, number: true },
  { re: /\b(?:use this(?: one)?|this one)$/i, strong: true, rank: 3, says: 'use this' },
  { re: /\b(?:approved|signed off)$/i, strong: true, rank: 3, says: 'approved' },
  { re: /\b(?:final|finals|finalised|finalized)\s?(\d{1,2})?$/i, strong: true, rank: 2, says: 'final' },
  { re: /\blatest$/i, strong: true, rank: 2, says: 'latest' },
  { re: /\bdraft\s?(\d{1,2})?$/i, strong: true, rank: 0 },
  { re: /\b(?:revised|amended|amends)\s?(\d{1,2})?$/i, strong: true, rank: 1 },
  { re: /\b(?:new|newest|updated|edit|edited|old|copy)$/i, strong: false, rank: 0 },
  { re: /\((\d{1,3})\)$/, strong: false, rank: 0 },
];

// Splits "Banner_v3_FINAL.png" into what it's called ("banner") and what its name claims.
function readName(fileName) {
  const ext = path.extname(fileName);
  let rest = path.basename(fileName, ext).replace(/[_\-.]+(?!\d)/g, ' ').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  let rank = 0;
  let number = null;
  let says = null;
  let strong = false;
  let marked = false;
  for (;;) {
    let hit = null;
    for (const m of MARKERS) {
      const match = rest.match(m.re);
      // Something has to be left over: a file just called "final.pdf" isn't a version of anything.
      if (match && rest.slice(0, match.index).trim()) { hit = { m, match }; break; }
    }
    if (!hit) break;
    const { m, match } = hit;
    marked = true;
    strong = strong || m.strong;
    if (m.rank > rank) { rank = m.rank; says = m.says || null; }
    if (m.number && number === null) number = Number(match[1]);
    rest = rest.slice(0, match.index).trim();
  }
  return { base: rest.toLowerCase(), label: rest, rank, number, says, strong, marked };
}

function sameType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  return { '.jpeg': '.jpg', '.tiff': '.tif' }[ext] || ext;
}

// Does this file's name make a better claim than the newest one's?
function outclaims(other, newest) {
  const bothNumbered = other.number !== null && newest.number !== null;
  if (bothNumbered && other.number > newest.number) return true;
  if (other.rank <= newest.rank) return false;
  // "v3 final" then "v4": work carried on after the so-called final.
  return !(bothNumbered && newest.number > other.number);
}

// Picks the file to keep, and says why. `sure` is false when the date and the names disagree.
function pickReal(files) {
  const newest = files[0];
  const rivals = files.slice(1);
  if (rivals.some((f) => newest.mtimeMs - f.mtimeMs < SAME_TIME)) {
    const best = [...files].sort((a, b) => (b.number ?? -1) - (a.number ?? -1) || b.rank - a.rank)[0];
    return { keep: best.file, sure: false, reason: 'Some of these were changed at the same moment, so the dates don\u2019t help. Check before you tidy.' };
  }
  const rival = rivals.filter((f) => outclaims(f, newest)).sort((a, b) => b.rank - a.rank || (b.number ?? -1) - (a.number ?? -1))[0];
  if (rival) {
    const name = path.basename(rival.file);
    const claim = rival.rank > newest.rank && rival.says ? `says \u201c${rival.says}\u201d` : 'has a higher version number';
    return { keep: newest.file, sure: false, reason: `This one is the newest, but ${name} ${claim}. Check before you tidy.` };
  }
  const numbers = files.map((f) => f.number).filter((n) => n !== null);
  const why = [];
  if (newest.number !== null && numbers.length > 1) why.push('it has the highest version number');
  if (newest.says) why.push(`${why.length ? '' : 'it '}says \u201c${newest.says}\u201d`);
  return { keep: newest.file, sure: true, reason: why.length ? `Newest, and ${why.join(' and ')}.` : 'Changed most recently.' };
}

function listFolders(folders, maxDepth, ignored) {
  const files = [];
  const layouts = [];
  const seen = new Set();
  const walk = (root, dir, depth) => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key) || isProtectedPath(dir)) return;
    seen.add(key);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink() || isProtectedPath(file)) continue;
      if (entry.isDirectory()) {
        if (depth < maxDepth && !SKIP_FOLDERS.includes(entry.name.toLowerCase())) walk(root, file, depth + 1);
      } else if (entry.isFile() && !isSystemFile(entry.name) && !isPartialDownload(entry.name)) {
        if (LAYOUT_TYPES.includes(path.extname(entry.name).toLowerCase())) layouts.push(file);
        if (!isIgnored(file, ignored)) files.push({ file, dir, root });
      }
    }
  };
  // Longest first, so a project folder inside a wider one is treated as its own root.
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) walk(folder, folder, 0);
  return { files, layouts };
}

// Is there a layout file in the same project that might link to this group? A project is the
// folder above ("Project Files" next to "Export"), unless that is the folder being searched.
function hasLayoutNearby(group, layouts) {
  if (!LINKABLE_TYPES.includes(group.type)) return false;
  const own = new Set(group.versions.map((v) => v.file));
  const { dir, root } = group;
  const up = path.dirname(dir);
  const atRoot = path.resolve(dir) === path.resolve(root);
  const scope = atRoot || path.resolve(up) === path.resolve(root) ? dir : up;
  return layouts.some((l) => !own.has(l) && (atRoot ? path.dirname(l) === dir : l.startsWith(scope + path.sep)));
}

// Returns [{ name, type, dir, versions: [{ file, size, mtimeMs }], keep, sure, reason, linked }],
// versions newest first. Groups where the answer is clear come first.
function findVersions(folders, { ignored = [], maxDepth = 5 } = {}) {
  const { files, layouts } = listFolders(folders, maxDepth, ignored);
  const groups = new Map();
  for (const { file, dir, root } of files) {
    const name = path.basename(file);
    const type = sameType(name);
    if (!type) continue;
    const read = readName(name);
    const key = [dir.toLowerCase(), read.base, type].join('\n');
    if (!groups.has(key)) groups.set(key, { label: read.label, type, dir, root, versions: [] });
    groups.get(key).versions.push({ file, ...read });
  }
  const found = [];
  for (const group of groups.values()) {
    if (group.versions.length < 2 || !group.versions.some((v) => v.strong)) continue;
    const versions = [];
    for (const v of group.versions) {
      try {
        const stat = fs.statSync(v.file);
        versions.push({ ...v, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {
        // Gone since it was listed.
      }
    }
    if (versions.length < 2) continue;
    versions.sort((a, b) => b.mtimeMs - a.mtimeMs);
    found.push({
      name: group.label,
      type: group.type,
      dir: group.dir,
      versions: versions.map(({ file, size, mtimeMs }) => ({ file, size, mtimeMs })),
      ...pickReal(versions),
      linked: hasLayoutNearby({ ...group, versions }, layouts),
    });
  }
  const order = (g) => (g.sure && !g.linked ? 0 : 1);
  return found.sort((a, b) => order(a) - order(b) || b.versions.length - a.versions.length || a.name.localeCompare(b.name));
}

// Moves the superseded versions in one group into "Old versions", next to the one being kept.
// Each move goes in the history, so it can be undone. Nothing moves if the kept file has gone.
function setAside(group, keep, { dryRun, history }) {
  const files = group.versions.map((v) => v.file);
  if (!files.includes(keep)) return [{ file: keep, ok: false, message: 'Not offered by the last scan' }];
  const others = files.filter((f) => f !== keep);
  if (!fs.existsSync(keep)) return others.map((file) => ({ file, ok: false, message: 'Left alone, as the one to keep has gone' }));
  return others.map((file) => {
    if (!fs.existsSync(file)) return { file, ok: false, message: 'No longer there' };
    try {
      const done = applyPlan({ from: file, destDir: path.join(group.dir, OLD_FOLDER), ruleId: RULE_ID }, { dryRun, history });
      return { file, ok: true, to: done.to, dryRun };
    } catch {
      return { file, ok: false, message: 'Open in another app, or read-only' };
    }
  });
}

module.exports = { findVersions, setAside, readName, pickReal, OLD_FOLDER, RULE_ID };
