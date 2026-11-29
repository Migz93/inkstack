export const MAX_WIFI_SSID_BYTES = 32;
export const MAX_WIFI_PASSWORD_BYTES = 64;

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
        ['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]'].includes(url.hostname)) return;
    return url.origin;
  } catch {
    return;
  }
}
