import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyWakeDelay } from '../dist/hardware/dailyWake.js';

test('daily wake uses local calendar dates and rounds up to whole firmware minutes', () => {
  const wake = { time: '01:00', timezone: 'Europe/London' };
  assert.equal(dailyWakeDelay(wake, Date.parse('2026-11-30T16:39:38Z')), 8 * 3600 + 21 * 60);
  assert.equal(dailyWakeDelay(wake, Date.parse('2026-07-20T23:59:30Z')), 60);
  assert.equal(dailyWakeDelay(wake, Date.parse('2026-07-21T00:00:00Z')), 86400);
  assert.equal(dailyWakeDelay({ time: '01:00', timezone: 'Asia/Kathmandu' }, Date.parse('2026-07-20T18:00:00Z')), 4500);
});

test('daily wake moves forward by the spring gap and uses the first occurrence in autumn', () => {
  const wake = { time: '01:00', timezone: 'Europe/London' };
  assert.equal(dailyWakeDelay(wake, Date.parse('2026-03-29T00:30:00Z')), 1800);
  assert.equal(dailyWakeDelay(wake, Date.parse('2026-10-24T23:30:00Z')), 1800);
  assert.equal(dailyWakeDelay(wake, Date.parse('2026-10-25T00:10:00Z')), 24 * 3600 + 50 * 60);
});
