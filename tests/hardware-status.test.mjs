import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardServerAddress } from '../src/types/hardwareNetwork.ts';
import { connectionStatus, formatUptime, timeAgo, wakeDifference, OFFLINE_AFTER_MS } from '../ui/src/lib/hardwareStatus.ts';

test('board network setup rejects IPv4 loopback addresses across the whole range', () => {
  assert.equal(boardServerAddress('http://127.0.0.1:9305'), undefined);
  assert.equal(boardServerAddress('http://127.8.9.10:9305'), undefined);
  assert.equal(boardServerAddress('http://127.1:9305'), undefined);
  assert.equal(boardServerAddress('http://127.example.test:9305'), 'http://127.example.test:9305');
  assert.equal(boardServerAddress('http://192.168.1.2:9305'), 'http://192.168.1.2:9305');
});

test('connection status distinguishes first pairing, current check-ins and an offline board', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  assert.equal(connectionStatus(null, now), 'Waiting for first check-in');
  assert.equal(connectionStatus('invalid', now), 'Waiting for first check-in');
  assert.equal(connectionStatus(new Date(now - OFFLINE_AFTER_MS).toISOString(), now), 'Online');
  assert.equal(connectionStatus(new Date(now - OFFLINE_AFTER_MS - 1).toISOString(), now), 'Offline');
  assert.equal(connectionStatus(new Date(now + 1000).toISOString(), now), 'Online');
});

test('relative times and reported uptime stay readable across time boundaries', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const ago = seconds => timeAgo(new Date(now - seconds * 1000).toISOString(), now);
  assert.equal(ago(-1), 'Just now');
  assert.equal(ago(30), '30 seconds ago');
  assert.equal(ago(60), '1 minute ago');
  assert.equal(ago(3600), '1 hour ago');
  assert.equal(ago(86400), '1 day ago');
  assert.equal(timeAgo('invalid', now), 'Unknown');
  assert.equal(formatUptime(25), '25s');
  assert.equal(formatUptime(121), '2m');
  assert.equal(formatUptime(3660), '1h 1m');
  assert.equal(formatUptime(90000), '1d 1h');
});

test('wake differences distinguish ordinary delay, a possible reset and an overdue check-in', () => {
  const expected = '2026-01-01T12:00:00.000Z';
  assert.equal(wakeDifference(expected, expected), 'Within 1 second');
  assert.equal(wakeDifference(expected, '2026-01-01T12:00:08.000Z'), '8s late');
  assert.equal(wakeDifference(expected, '2026-01-01T11:57:00.000Z'), '3m early · possible reset or early wake');
  assert.equal(wakeDifference(expected, '2026-01-01T12:01:32.000Z'), '1m 32s late · overdue check-in');
});
