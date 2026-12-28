'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

// The only way the UI talks to the main process.
contextBridge.exposeInMainWorld('folderTidy', {
  // 'win32', 'darwin' or 'linux'. The UI uses it to name things the way each system does.
  platform: process.platform,
  getState: () => ipcRenderer.invoke('get-state'),
  setPaused: (paused) => ipcRenderer.invoke('set-paused', paused),
  saveRules: (rules) => ipcRenderer.invoke('save-rules', rules),
  saveSources: (sources) => ipcRenderer.invoke('save-sources', sources),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  undo: (id) => ipcRenderer.invoke('undo', id),
  openFolder: (folder) => ipcRenderer.invoke('open-folder', folder),
  pickFolder: (title) => ipcRenderer.invoke('pick-folder', title),
  checkNow: () => ipcRenderer.invoke('check-now'),
  // The full path of a file dropped onto the window.
  pathForFile: (file) => webUtils.getPathForFile(file),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  moveChecked: (files) => ipcRenderer.invoke('move-checked', files),
  binFiles: (files) => ipcRenderer.invoke('bin-files', files),
  setIgnored: (file, ignore) => ipcRenderer.invoke('set-ignored', file, ignore),
  saveArchive: (patch) => ipcRenderer.invoke('save-archive', patch),
  archiveScan: () => ipcRenderer.invoke('archive-scan'),
  archiveRun: (folders) => ipcRenderer.invoke('archive-run', folders),
  archiveRestore: (id) => ipcRenderer.invoke('archive-restore', id),
  archiveIgnore: (folder, ignore) => ipcRenderer.invoke('archive-ignore', folder, ignore),
  cleanScanJunk: () => ipcRenderer.invoke('clean-scan-junk'),
  cleanJunk: (ids) => ipcRenderer.invoke('clean-junk', ids),
  emptyBin: () => ipcRenderer.invoke('empty-bin'),
  cleanScanBig: () => ipcRenderer.invoke('clean-scan-big'),
  cleanBinBig: (files) => ipcRenderer.invoke('clean-bin-big', files),
  saveCleaner: (patch) => ipcRenderer.invoke('save-cleaner', patch),
  onCleanProgress: (callback) => ipcRenderer.on('clean-progress', (_e, p) => callback(p)),
  showItem: (file) => ipcRenderer.invoke('show-item', file),
  onArchiveProgress: (callback) => ipcRenderer.on('archive-progress', (_e, p) => callback(p)),
  onRunArchiveScan: (callback) => ipcRenderer.on('run-archive-scan', () => callback()),
  onRunCheck: (callback) => ipcRenderer.on('run-check', () => callback()),
  onShowPage: (callback) => ipcRenderer.on('show-page', (_e, page) => callback(page)),
  onStateChanged: (callback) => ipcRenderer.on('state-changed', () => callback()),
});
