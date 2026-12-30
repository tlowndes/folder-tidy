'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inQuietHours, pauseEnd, isValidTime } = require('../lib/schedule');

const at = (h, m) => new Date(2026, 11, 30, h, m).getTime();

test('quiet hours cover a window that runs over midnight', () => {
  assert.equal(inQuietHours(at(23, 0), '22:00', '08:00'), true);
  assert.equal(inQuietHours(at(7, 59), '22:00', '08:00'), true);
  assert.equal(inQuietHours(at(8, 0), '22:00', '08:00'), false);
  assert.equal(inQuietHours(at(12, 0), '22:00', '08:00'), false);
});

test('quiet hours work inside one day, and blank means off', () => {
  assert.equal(inQuietHours(at(13, 30), '13:00', '14:00'), true);
  assert.equal(inQuietHours(at(14, 0), '13:00', '14:00'), false);
  assert.equal(inQuietHours(at(3, 0), '', ''), false);
  assert.equal(inQuietHours(at(3, 0), '22:00', '22:00'), false);
});

test('timed pauses end after an hour, at midnight, or never', () => {
  const now = at(10, 0);
  assert.equal(pauseEnd('1h', now), now + 3600000);
  assert.equal(pauseEnd('tomorrow', now), at(0, 0) + 24 * 3600000);
  assert.equal(pauseEnd('forever', now), Infinity);
  assert.equal(pauseEnd('nonsense', now), null);
});

test('times must be HH:MM', () => {
  assert.equal(isValidTime('08:05'), true);
  assert.equal(isValidTime('8:05'), false);
  assert.equal(isValidTime('25:00'), false);
});
