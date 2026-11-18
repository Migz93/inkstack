import assert from 'node:assert/strict';
import { test } from 'node:test';
import { provisionFirmware } from '../ui/src/lib/usbFirmware.ts';

function fakeBoard(id) {
  const encoder = new TextEncoder();
  const commands = [];
  let inbox;
  let closed = false;
  const port = {
    readable: new ReadableStream({ start(controller) { inbox = controller; } }),
    writable: new WritableStream({
      write(bytes) {
        const line = new TextDecoder().decode(bytes).trim();
        commands.push(line);
        if (line === 'INKSTACK_HELLO') {
          inbox.enqueue(encoder.encode('log output\r\nINKSTACK_'));
          inbox.enqueue(encoder.encode('READY ' + id + '\r\n'));
        } else {
          inbox.enqueue(encoder.encode('INKSTACK_SAVED\r\n'));
        }
      },
    }),
    async open(options) { assert.equal(options.baudRate, 115200); },
    async close() { closed = true; },
  };
  return { port, commands, isClosed: () => closed };
}

test('USB provisioning waits for the matching firmware and sends Wi-Fi settings over USB', async () => {
  globalThis.window = { setTimeout };
  const board = fakeBoard('seeed-ee04');
  const wifi = { ssid: 'test network', password: 'test password', server: 'http://inkstack.example:9305' };
  let issued = false;

  await provisionFirmware(board.port, 'seeed-ee04', wifi, async () => {
    assert.deepEqual(board.commands, ['INKSTACK_HELLO']);
    issued = true;
    return 'fixture-token';
  });
  assert(issued);
  assert.deepEqual(JSON.parse(board.commands[1]), { ...wifi, token: 'fixture-token' });
  assert(board.isClosed());

  const other = fakeBoard('other-board');
  await assert.rejects(provisionFirmware(other.port, 'seeed-ee04', wifi, async () => {
    assert.fail('A mismatched USB board must not get credentials');
  }), /different Inkstack board/);
  assert.deepEqual(other.commands, ['INKSTACK_HELLO']);
  assert(other.isClosed());
});
