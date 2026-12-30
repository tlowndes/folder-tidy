'use strict';

// Quiet hours and timed pauses. Times are "HH:MM" on the local clock.

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidTime(value) {
  return typeof value === 'string' && TIME.test(value);
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// True if now falls inside the quiet window. The window can run over midnight (22:00 to 08:00).
// Blank or equal times mean no quiet hours.
function inQuietHours(now, start, end) {
  if (!isValidTime(start) || !isValidTime(end) || start === end) return false;
  const d = new Date(now);
  const cur = d.getHours() * 60 + d.getMinutes();
  const s = toMinutes(start);
  const e = toMinutes(end);
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

// When a pause ends, for the choice picked: '1h', 'tomorrow' (midnight) or 'forever'.
function pauseEnd(choice, now = Date.now()) {
  if (choice === '1h') return now + 60 * 60 * 1000;
  if (choice === 'tomorrow') {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (choice === 'forever') return Infinity;
  return null;
}

module.exports = { isValidTime, inQuietHours, pauseEnd };
