import type { HardwareScreenProfile } from './api';

type Port = ConstructorParameters<typeof import('esptool-js').Transport>[0];
type Serial = { requestPort(): Promise<Port> };

export interface UsbDiagnostic {
  message: string;
  phase?: 'opening' | 'handshake' | 'sending' | 'saved' | 'rejected';
}
export type UsbObserver = (event: UsbDiagnostic) => void;
const ignoreDiagnostic: UsbObserver = () => {};

export class UsbBoardMismatchError extends Error {}

// Only known firmware messages reach the log. Never echo arbitrary serial data:
// a board could echo the setup JSON, including credentials, across several reads.
function boardMessage(line: string, boardId: string): string {
  if (line === 'INKSTACK_READY ' + boardId) return 'Board identified as the selected Inkstack board.';
  const known: Record<string, string> = {
    INKSTACK_SAVED: 'Board confirmed that Wi-Fi settings were saved.',
    INKSTACK_CONFIG_ERROR: 'Board rejected the setup settings.',
    'Configuration saved. Connecting to Wi-Fi.': 'Board is connecting to Wi-Fi.',
    'Inkstack check-in accepted.': 'Board reported an accepted Inkstack check-in.',
    'Inkstack returned an invalid screen assignment.': 'Board could not read its screen assignment.',
    'Could not open configuration storage.': 'Board could not open its configuration storage.',
    'Could not save configuration.': 'Board could not save its configuration.',
    'Setup line too long.': 'Board rejected an oversized setup command.',
  };
  if (Object.prototype.hasOwnProperty.call(known, line)) return known[line];
  const failure = /^Inkstack check-in failed \((-?\d{1,4})\)\.$/.exec(line);
  if (failure) return 'Board reported a check-in failure (code ' + failure[1] + ').';
  if (/^display PNG: (received|unavailable|failed)$/.test(line) ||
      /^display(?:-[12])? image: (displayed|unavailable|failed|display_failed)$/.test(line)) {
    return 'Board reported ' + line + '.';
  }
  return 'Additional serial output received; content hidden for privacy.';
}

export function getSerial(): Serial | undefined {
  return (navigator as Navigator & { serial?: Serial }).serial;
}

export interface WifiSettings {
  ssid: string;
  password: string;
  server: string;
  wakeIntervalSeconds?: number;
  hostname?: string;
}

const pause = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

export async function flashFirmware(
  port: Port, boardId: string, screen: HardwareScreenProfile, progress: (percent: number) => void,
  observe: UsbObserver = ignoreDiagnostic,
  beforeReset?: () => Promise<void>,
) {
  const profile = screen.flash;
  observe({ message: 'Loading firmware files from Inkstack.' });
  const files = await Promise.all(profile.files.map(async file => {
    const suffix = profile.version ? '?version=' + encodeURIComponent(profile.version) : '';
    const response = await fetch('/api/hardware/firmware/' + encodeURIComponent(boardId) + '/' +
      encodeURIComponent(screen.id) + '/' + encodeURIComponent(file.name) + suffix);
    if (!response.ok) throw new Error('Inkstack could not load the firmware for this board and screen.');
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length || data.length > 4 * 1024 * 1024) throw new Error('The firmware file has an invalid size.');
    return { address: file.address, data };
  }));
  const { ESPLoader, Transport } = await import('esptool-js');
  const transport = new Transport(port);
  const loader = new ESPLoader({ transport, baudrate: 115200 });
  try {
    observe({ message: 'Connecting to the USB bootloader.' });
    await loader.main();
    if (loader.chip.CHIP_NAME !== profile.chip) {
      throw new Error('Inkstack expected ' + profile.chip + ' but found ' + loader.chip.CHIP_NAME + '.');
    }
    observe({ message: 'Correct chip detected. Writing firmware.' });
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
    await beforeReset?.();
    // Native USB may disappear when the ROM reboots into the installed firmware.
    observe({ message: 'Firmware written. Restarting the board.' });
    await loader.after('hard_reset').catch(() => {
      observe({ message: 'Automatic reset was not confirmed. The board may need its Reset button.' });
    });
  } finally {
    await transport.disconnect().catch(() => undefined);
  }
}

export async function provisionFirmware(
  port: Port, boardId: string, wifi: WifiSettings, getCredential: () => Promise<string>,
  observe: UsbObserver = ignoreDiagnostic,
  getSavedPassword?: () => Promise<string>,
) {
  observe({ phase: 'opening', message: 'Opening USB serial at 115200 baud.' });
  // After a reset, the browser may briefly retain a stale USB handle.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await port.open({ baudRate: 115200 });
      break;
    } catch (error) {
      if (attempt >= 3) {
        observe({ message: 'The USB port could not be opened. Close other serial monitors and select the current port.' });
        throw error;
      }
      observe({ message: 'USB is reconnecting after reset. Retrying the port.' });
      await pause(400);
    }
  }

  try {
    // TinyUSB CDC needs the host control lines asserted before it can reply.
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    observe({ phase: 'handshake', message: 'USB opened and control signals enabled. Waiting for Inkstack firmware.' });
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
      let receivedBytes = 0;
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
            if (line) observe({ message: boardMessage(line, boardId) });
            if (line === expected) return;
            if (line.startsWith('INKSTACK_READY ') && expected.startsWith('INKSTACK_READY ')) {
              throw new UsbBoardMismatchError('This USB port belongs to a different Inkstack board.');
            }
            if (line === 'INKSTACK_CONFIG_ERROR') {
              observe({ phase: 'rejected', message: 'Setup settings were not saved by the board.' });
              throw new Error('The board could not save the Wi-Fi settings.');
            }
            newline = buffer.indexOf('\n');
          }

          if (retry && Date.now() >= retryAt) {
            await retry();
            retryAt = Date.now() + 350;
          }
          const data = await Promise.race([pending, pause(150).then(() => undefined)]);
          if (!data) continue;
          if (data.done) {
            observe({ message: 'USB disconnected while waiting for the firmware reply.' });
            throw new Error('The USB port disconnected. Reconnect the board to finish Wi-Fi setup.');
          }
          receivedBytes += data.value.byteLength;
          buffer = (buffer + decoder.decode(data.value, { stream: true })).slice(-4096);
          pending = reader!.read().catch(() => ({ done: true, value: undefined }) as const);
        }
        observe({ message: receivedBytes === 0
          ? 'Timed out: no serial bytes were received from the board.'
          : 'Timed out: serial data arrived, but the expected Inkstack reply was missing.' });
        throw new Error('The firmware did not respond on this USB port. Press Reset once, wait for the board to reconnect, then choose its current USB port to retry.');
      }

      await receive('INKSTACK_READY ' + boardId, () => send('INKSTACK_HELLO'));
      const password = getSavedPassword ? await getSavedPassword() : wifi.password;
      const token = await getCredential();
      observe({ phase: 'sending', message: 'Sending Wi-Fi settings and pairing credential over USB. Values are hidden.' });
      await send(JSON.stringify({ ...wifi, password, token }));
      await receive('INKSTACK_SAVED');
      observe({ phase: 'saved', message: 'USB setup completed.' });
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
      writer.releaseLock();
    }
  } finally {
    await port.close().catch(() => undefined);
    observe({ message: 'USB port released.' });
  }
}
