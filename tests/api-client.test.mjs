import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tsImport } from 'tsx/esm/api';

const { api } = await tsImport('../ui/src/lib/api.ts', import.meta.url);

test('a write can time out while another write waits for the shared CSRF token', { timeout: 2000 }, async t => {
  const first = new AbortController();
  const second = new AbortController();
  const signals = [first.signal, second.signal].values();
  t.mock.method(AbortSignal, 'timeout', () => signals.next().value);

  const { promise, resolve } = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/auth/csrf-token') {
      assert.equal(options.signal, undefined);
      return promise;
    }
    assert.equal(url, '/api/hardware/setup-defaults/password');
    assert.deepEqual(JSON.parse(options.body), { ssid: 'Second Wi-Fi' });
    assert.equal(options.headers.get('X-CSRF-Token'), 'fixture-token');
    assert.equal(options.signal, second.signal);
    return Response.json({ password: 'fixture-password' });
  });

  const timedOut = api.getHardwareSetupPassword('First Wi-Fi');
  const stillWaiting = api.getHardwareSetupPassword('Second Wi-Fi');
  const reason = new DOMException('Request timed out', 'TimeoutError');
  first.abort(reason);
  try {
    await assert.rejects(timedOut, error => error === reason);
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    resolve(Response.json({ token: 'fixture-token' }));
  }
  assert.deepEqual(await stillWaiting, { password: 'fixture-password' });
  assert.equal(fetch.mock.callCount(), 2);
});

test('a stalled generation status request ends at the polling deadline', { timeout: 2000 }, async t => {
  const realSetTimeout = globalThis.setTimeout;
  const deadline = t.mock.method(globalThis, 'setTimeout', (callback, timeout) => {
    assert(timeout > 0 && timeout <= 15 * 60_000);
    return realSetTimeout(callback, 0);
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url === '/auth/csrf-token') return Response.json({ token: 'fixture-token' });
    if (url === '/api/generate/screen/fixture') return Response.json({ jobId: 'fixture-job' });
    assert.equal(url, '/api/generate/jobs/fixture-job');
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });

  await assert.rejects(api.generateScreen('fixture'), /still running in the background/);
  assert.equal(deadline.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 3);
});


test('generation keeps polling after a transient status failure and a wall-clock jump', async t => {
  let posts = 0;
  let reads = 0;
  const wallClock = Date.now();
  t.mock.method(Date, 'now', () => wallClock + (reads ? 60 * 60_000 : 0));
  globalThis.window = { setTimeout: callback => queueMicrotask(callback) };
  t.after(() => { delete globalThis.window; });
  t.mock.method(globalThis, 'fetch', async (url, { method } = {}) => {
    if (url === '/auth/csrf-token') return Response.json({ token: 'fixture-token' });
    if (url === '/api/generate/screen/fixture') {
      assert.equal(method, 'POST');
      posts++;
      return Response.json({ jobId: 'fixture-job' });
    }
    assert.equal(url, '/api/generate/jobs/fixture-job');
    reads++;
    return reads === 1 ? new Response(null, { status: 503 }) : Response.json({ status: 'complete' });
  });
  await api.generateScreen('fixture');
  assert.equal(posts, 1);
  assert.equal(reads, 2);
});
