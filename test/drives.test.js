'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { listRemovableDrives, parseDrives, newDrives } = require('../lib/drives');
const { isSyncedPath, isProtectedPath } = require('../lib/safety');
const path = require('path');

test('parseDrives turns letters into drive roots and ignores other lines', () => {
  assert.deepStrictEqual(parseDrives('E:\r\nF:\r\n\r\nnot a drive\n'), ['E:\\', 'F:\\']);
});

test('newDrives returns only drives that were not there before', () => {
  assert.deepStrictEqual(newDrives(['E:\\'], ['E:\\', 'F:\\']), ['F:\\']);
  assert.deepStrictEqual(newDrives(['E:\\'], []), []);
});

test('listRemovableDrives finds nothing outside Windows', async () => {
  assert.deepStrictEqual(await listRemovableDrives({ platform: 'linux' }), []);
});

test('listRemovableDrives reads drives from PowerShell on Windows', async () => {
  const run = (cmd, args, opts, cb) => cb(null, 'G:\r\n');
  assert.deepStrictEqual(await listRemovableDrives({ platform: 'win32', run }), ['G:\\']);
});

test('listRemovableDrives returns nothing when PowerShell fails', async () => {
  const run = (cmd, args, opts, cb) => cb(new Error('no powershell'));
  assert.deepStrictEqual(await listRemovableDrives({ platform: 'win32', run }), []);
});

test('Proton Drive is a synced folder, and no longer a protected one', () => {
  const win = { pathApi: path.win32, home: 'C:\\Users\\Tom' };
  assert.strictEqual(isSyncedPath('C:\\Users\\Tom\\Proton Drive\\Work', win), true);
  assert.strictEqual(isSyncedPath('C:\\Users\\Tom\\Downloads', win), false);
  assert.strictEqual(isProtectedPath('C:\\Users\\Tom\\Proton Drive\\Work', win), false);
});
