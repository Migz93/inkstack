import assert from 'node:assert/strict';
import { test } from 'node:test';
import { provisionFirmware } from '../ui/src/lib/usbFirmware.ts';

function fakeBoard(id, beforeReady = 'log output\r\n', acknowledge = true) {
  const encoder = new TextEncoder();
  const commands = [];
  let inbox;
  let closed = false;
  let signalsReady = false;
  const port = {
    readable: new ReadableStream({ start(controller) { inbox = controller; } }),
    writable: new WritableStream({
      write(bytes) {
        const line = new TextDecoder().decode(bytes).trim();
        commands.push(line);
        if (!signalsReady) return;
        if (line === 'INKSTACK_HELLO') {
          const midway = Math.floor(beforeReady.length / 2);
          inbox.enqueue(encoder.encode(beforeReady.slice(0, midway)));
          inbox.enqueue(encoder.encode(beforeReady.slice(midway) + 'INKSTACK_'));
          inbox.enqueue(encoder.encode('READY ' + id + '\r\n'));
        } else {
          if (acknowledge === 'reject') inbox.enqueue(encoder.encode('INKSTACK_CONFIG_ERROR\r\n'));
          else if (acknowledge) inbox.enqueue(encoder.encode('INKSTACK_SAVED\r\n'));
          else inbox.close();
        }
      },
    }),
    async setSignals(signals) {
      assert.deepEqual(signals, { dataTerminalReady: true, requestToSend: true });
      signalsReady = true;
    },
    async open(options) { assert.equal(options.baudRate, 115200); },
    async close() { closed = true; },
  };
  return { port, commands, isClosed: () => closed, signalsReady: () => signalsReady };
}

test('USB provisioning waits for the matching firmware and sends Wi-Fi and hostname settings', async () => {
  globalThis.window = { setTimeout };
  const board = fakeBoard('seeed-ee04');
  const wifi = { ssid: 'test network', password: 'test password', server: 'http://inkstack.example:9305', hostname: 'desk-panel' };
  let issued = false;

  await provisionFirmware(board.port, 'seeed-ee04', wifi, async () => {
    assert.deepEqual(board.commands, ['INKSTACK_HELLO']);
    issued = true;
    return 'fixture-token';
  });
  assert(issued);
  assert(board.signalsReady());
  assert.deepEqual(JSON.parse(board.commands[1]), { ...wifi, token: 'fixture-token' });
  assert(board.isClosed());

  const other = fakeBoard('other-board');
  await assert.rejects(provisionFirmware(other.port, 'seeed-ee04', wifi, async () => {
    assert.fail('A mismatched USB board must not get credentials');
  }), /different Inkstack board/);
  assert.deepEqual(other.commands, ['INKSTACK_HELLO']);
  assert(other.isClosed());
});

test('a failed USB control signal stops setup before issuing a credential and releases the port', async () => {
  const board = fakeBoard('seeed-ee04');
  board.port.setSignals = async () => { throw new Error('USB signals unavailable'); };
  await assert.rejects(provisionFirmware(board.port, 'seeed-ee04', {
    ssid: 'fixture', password: '', server: 'http://inkstack.example:9305',
  }, async () => assert.fail('No credential should be issued before the firmware responds')),
  /USB signals unavailable/);
  assert.deepEqual(board.commands, []);
  assert(board.isClosed());
});


test('USB diagnostics hide split credential echoes and retain useful firmware messages', async () => {
  globalThis.window = { setTimeout };
  const wifi = { ssid: 'private-ssid', password: 'private-password', server: 'http://private-host:9305' };
  const token = 'private-token';
  const board = fakeBoard('seeed-ee04', [JSON.stringify({ ...wifi, token }), 'Inkstack check-in failed (401).',
    'display image: displayed', 'display-2 image: display_failed', 'display-1 image: ' + token, ''].join('\r\n'));
  const events = [];
  await provisionFirmware(board.port, 'seeed-ee04', wifi, async () => token, event => events.push(event));
  const log = JSON.stringify(events);
  for (const secret of [...Object.values(wifi), token]) assert(!log.includes(secret));
  assert.match(log, /content hidden for privacy/);
  assert.match(log, /check-in failure \(code 401\)/);
  assert.match(log, /Board reported display image: displayed\./);
  assert.match(log, /Board reported display-2 image: display_failed\./);
  assert.deepEqual(events.filter(event => event.phase).map(event => event.phase), ['opening', 'handshake', 'sending', 'saved']);
  assert.match(events.at(-1).message, /USB port released/);
});

test('USB disconnect after sending settings is distinguishable from unsent configuration', async () => {
  const board = fakeBoard('seeed-ee04', '', false);
  const events = [];
  await assert.rejects(provisionFirmware(board.port, 'seeed-ee04', {
    ssid: 'fixture', password: '', server: 'http://inkstack.example:9305',
  }, async () => 'fixture-token', event => events.push(event)), /USB port disconnected/);
  assert(events.some(event => event.phase === 'sending'));
  assert(!events.some(event => event.phase === 'saved'));
  assert(board.isClosed());
});

test('USB silence times out with useful diagnostics and no credential issuance', async t => {
  let clock = 0;
  t.mock.method(Date, 'now', () => { clock += 13000; return clock; });
  const board = fakeBoard('seeed-ee04');
  const events = [];
  await assert.rejects(provisionFirmware(board.port, 'seeed-ee04', {
    ssid: 'fixture', password: '', server: 'http://inkstack.example:9305',
  }, async () => assert.fail('Silent firmware must not receive credentials'), event => events.push(event)), /firmware did not respond/);
  assert(events.some(event => /no serial bytes/.test(event.message)));
  assert(board.isClosed());
});


test('an explicit settings rejection is distinct from losing the saved acknowledgement', async () => {
  const board = fakeBoard('seeed-ee04', '', 'reject');
  const events = [];
  await assert.rejects(provisionFirmware(board.port, 'seeed-ee04', {
    ssid: 'fixture', password: '', server: 'http://inkstack.example:9305',
  }, async () => 'fixture-token', event => events.push(event)), /could not save/);
  assert(events.some(event => event.phase === 'rejected'));
  assert(!events.some(event => event.phase === 'saved'));
  assert(board.isClosed());
});
