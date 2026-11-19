import type { BoardProfile } from './api';

type FlashProfile = BoardProfile['flash'];
type Port = ConstructorParameters<typeof import('esptool-js').Transport>[0];
type Serial = { requestPort(): Promise<Port> };

export function getSerial(): Serial | undefined {
  return (navigator as Navigator & { serial?: Serial }).serial;
}

export interface WifiSettings {
  ssid: string;
  password: string;
  server: string;
}

const pause = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

export async function flashFirmware(
  port: Port, boardId: string, profile: FlashProfile, progress: (percent: number) => void,
) {
  const files = await Promise.all(profile.files.map(async file => {
    const response = await fetch('/api/hardware/firmware/' + encodeURIComponent(boardId) + '/' + encodeURIComponent(file.name));
    if (!response.ok) throw new Error('Inkstack could not load the firmware for this board.');
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length || data.length > 4 * 1024 * 1024) throw new Error('The firmware file has an invalid size.');
    return { address: file.address, data };
  }));
  const { ESPLoader, Transport } = await import('esptool-js');
  const transport = new Transport(port);
  const loader = new ESPLoader({ transport, baudrate: 115200 });
  try {
    await loader.main();
    if (loader.chip.CHIP_NAME !== profile.chip) {
      throw new Error('Inkstack expected ' + profile.chip + ' but found ' + loader.chip.CHIP_NAME + '.');
    }
    const total = files.reduce((sum, file) => sum + file.data.length, 0);
    await loader.writeFlash({
      fileArray: files,
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (index, written, length) => {
        const finished = files.slice(0, index).reduce((sum, file) => sum + file.data.length, 0);
        progress(Math.round((finished + files[index].data.length * written / length) * 100 / total));
      },
    });
    // Native USB may disappear when the ROM reboots into the installed firmware.
    await loader.after('hard_reset').catch(() => undefined);
  } finally {
    await transport.disconnect().catch(() => undefined);
  }
}

export async function provisionFirmware(
  port: Port, boardId: string, wifi: WifiSettings, getCredential: () => Promise<string>,
) {
  // After a reset, the browser may briefly retain a stale USB handle.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await port.open({ baudRate: 115200 });
      break;
    } catch (error) {
      if (attempt >= 3) throw error;
      await pause(400);
    }
  }

  try {
    // TinyUSB CDC needs the host control lines asserted before it can reply.
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    const reader = port.readable?.getReader();
    const writer = port.writable?.getWriter();
    if (!reader || !writer) {
      reader?.releaseLock();
      writer?.releaseLock();
      throw new Error('The USB serial port is unavailable.');
    }

    try {
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      let buffer = '';
      let pending = reader.read().catch(() => ({ done: true, value: undefined }) as const);
      const send = (text: string) => writer.write(encoder.encode(text + '\n'));

      async function receive(expected: string, retry?: () => Promise<void>) {
        const deadline = Date.now() + 12000;
        let retryAt = 0;
        while (Date.now() < deadline) {
          let newline = buffer.indexOf('\n');
          while (newline !== -1) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line === expected) return;
            if (line.startsWith('INKSTACK_READY ') && expected.startsWith('INKSTACK_READY ')) {
              throw new Error('This USB port belongs to a different Inkstack board.');
            }
            if (line === 'INKSTACK_CONFIG_ERROR') throw new Error('The board could not save the Wi-Fi settings.');
            newline = buffer.indexOf('\n');
          }

          if (retry && Date.now() >= retryAt) {
            await retry();
            retryAt = Date.now() + 350;
          }
          const data = await Promise.race([pending, pause(150).then(() => undefined)]);
          if (!data) continue;
          if (data.done) throw new Error('The USB port disconnected. Reconnect the board to finish Wi-Fi setup.');
          buffer = (buffer + decoder.decode(data.value, { stream: true })).slice(-4096);
          pending = reader!.read().catch(() => ({ done: true, value: undefined }) as const);
        }
        throw new Error('The firmware did not respond on this USB port. Press Reset once, wait for the board to reconnect, then choose its current USB port using Set up Wi-Fi.');
      }

      await receive('INKSTACK_READY ' + boardId, () => send('INKSTACK_HELLO'));
      const token = await getCredential();
      await send(JSON.stringify({ ...wifi, token }));
      await receive('INKSTACK_SAVED');
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
      writer.releaseLock();
    }
  } finally {
    await port.close().catch(() => undefined);
  }
}
