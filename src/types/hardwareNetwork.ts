export const MAX_WIFI_SSID_BYTES = 32;
export const MAX_WIFI_PASSWORD_BYTES = 64;

export const MAX_BOARD_HOSTNAME_LENGTH = 31;
export const BOARD_HOSTNAME_PATTERN = '[a-zA-Z0-9](?:[a-zA-Z0-9\\-]{0,29}[a-zA-Z0-9])?';
const boardHostnamePattern = new RegExp('^' + BOARD_HOSTNAME_PATTERN + '$');
export const BOARD_HOSTNAME_HELP = 'Use up to 31 letters, numbers or hyphens, starting and ending with a letter or number.';

export function isBoardHostname(value: string): boolean {
  return boardHostnamePattern.test(value);
}

export function suggestedBoardHostname(name: string): string {
  return name.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, MAX_BOARD_HOSTNAME_LENGTH).replace(/-+$/, '');
}

export function wifiByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function boardServerAddress(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.includes('@')) return;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' || url.pathname !== '/' || url.search || url.hash ||
        url.username || url.password || url.origin.length > 200 ||
        /^127(?:\.\d{1,3}){3}$/.test(url.hostname) ||
        ['localhost', '[::1]', '0.0.0.0', '[::]'].includes(url.hostname)) return;
    return url.origin;
  } catch {
    return;
  }
}
