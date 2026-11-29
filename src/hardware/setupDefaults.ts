import { z } from 'zod';
import { getDb } from '../db/db.js';
import { boardServerAddress, MAX_WIFI_PASSWORD_BYTES, MAX_WIFI_SSID_BYTES, wifiByteLength } from '../types/hardwareNetwork.js';
import { HARDWARE_SETUP_DEFAULTS_SETTING, openHardwareWifiPassword, sealHardwareWifiPassword } from '../storage/sourceSecrets.js';

interface StoredSetupDefaults {
  ssid: string;
  server: string;
  password?: unknown;
}

export const setupDefaultsInput = z.object({
  ssid: z.string().refine(value => wifiByteLength(value) <= MAX_WIFI_SSID_BYTES && !value.includes('\0'), 'Use a Wi-Fi name of up to 32 bytes'),
  server: z.string().transform((value, context) => {
    if (!value.trim()) return '';
    const address = boardServerAddress(value);
    if (!address) {
      context.addIssue({ code: 'custom', message: 'Enter the local HTTP address the board can reach' });
      return z.NEVER;
    }
    return address;
  }),
  password: z.string().refine(value => wifiByteLength(value) <= MAX_WIFI_PASSWORD_BYTES && !value.includes('\0'), 'Use a password of up to 64 bytes')
    .nullable().optional(),
}).refine(value => !value.password || !!value.ssid, { path: ['ssid'], message: 'Enter the Wi-Fi name for this password' });

function readSetupDefaults(): StoredSetupDefaults {
  const row = getDb().prepare('SELECT value_json FROM settings WHERE key = ?').get(HARDWARE_SETUP_DEFAULTS_SETTING) as
    | { value_json: string }
    | undefined;
  return row ? JSON.parse(row.value_json) as StoredSetupDefaults : { ssid: '', server: '' };
}

export function getHardwareSetupDefaults() {
  const { ssid, server, password } = readSetupDefaults();
  return { ssid, server, hasPassword: password !== undefined };
}

export function updateHardwareSetupDefaults(input: z.output<typeof setupDefaultsInput>) {
  const previous = readSetupDefaults();
  const password = input.password
    ? sealHardwareWifiPassword(input.password)
    : input.password === undefined && previous.ssid === input.ssid ? previous.password : undefined;
  getDb().prepare(`INSERT INTO settings (key, value_json) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`)
    .run(HARDWARE_SETUP_DEFAULTS_SETTING, JSON.stringify({ ssid: input.ssid, server: input.server, password }));
}

export function getHardwareSetupPassword(ssid: string): string | undefined {
  const defaults = readSetupDefaults();
  if (defaults.ssid === ssid && defaults.password !== undefined) return openHardwareWifiPassword(defaults.password);
}
