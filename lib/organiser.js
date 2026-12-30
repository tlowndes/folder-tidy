'use strict';

const fs = require('fs');
const path = require('path');
const { matchRule, destinationFor } = require('./rules');
const { renameFor } = require('./naming');
const { isProtectedPath, isSystemFile, isPartialDownload, isIgnored } = require('./safety');
const { moveFile, moveBack } = require('./mover');
const { lazyText } = require('./contentmatch');

// Decides what to do with one file. Returns a plan object, or null to leave the file alone.
// Pure apart from reading the file's existence; nothing is moved here.
function planFile(filePath, rules, ignored = [], texts = null) {
  const fileName = path.basename(filePath);
  if (isPartialDownload(fileName) || isSystemFile(fileName) || isProtectedPath(filePath) || isIgnored(filePath, ignored)) return null;
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) return null;

  const getText = texts && texts.has(filePath) ? () => texts.get(filePath) : lazyText(filePath);
  const rule = matchRule(fileName, rules, { size: stat.size, mtimeMs: stat.mtimeMs, getText });
  if (!rule || !rule.destination) return null;

  // Already in its destination folder, so nothing to do. This also stops a moved
  // file from being picked up again when the watcher sees the new location.
  if (path.resolve(path.dirname(filePath)) === path.resolve(rule.destination)) return null;

  const plan = { from: filePath, destDir: destinationFor(rule, stat.mtime), ruleId: rule.id, size: stat.size };
  const name = renameFor(fileName, rule, stat.mtime);
  if (name !== fileName) plan.name = name;
  return plan;
}

// Applies a plan. In dry-run mode it returns the planned move without touching the file.
function applyPlan(plan, { dryRun, history }) {
  if (dryRun) return { ...plan, to: null, dryRun: true };
  let size = plan.size;
  if (size == null) { try { size = fs.statSync(plan.from).size; } catch { size = 0; } }
  const to = moveFile(plan.from, plan.destDir, plan.name);
  const entry = history.add({ from: plan.from, to, ruleId: plan.ruleId, size, renamed: !!plan.name });
  return { ...plan, to, dryRun: false, entryId: entry.id };
}

// Undoes one history entry. Returns { ok, reason }.
function undoEntry(entry, history) {
  if (entry.undone) return { ok: false, reason: 'Already undone' };
  if (!fs.existsSync(entry.to)) return { ok: false, reason: "Can't undo: file no longer there" };
  const restored = moveBack(entry.to, entry.from);
  history.markUndone(entry.id);
  return { ok: true, restoredTo: restored };
}

module.exports = { planFile, applyPlan, undoEntry };
