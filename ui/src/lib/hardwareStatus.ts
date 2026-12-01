// Legacy firmware checks in every 30 seconds. Also allow time for a sleeping board to reconnect.
export const OFFLINE_AFTER_MS = 90_000;

export function connectionStatus(lastSeenAt: string | null, now = Date.now(), nextWakeAt?: string | null) {
  if (!lastSeenAt || !Number.isFinite(Date.parse(lastSeenAt))) return 'Waiting for first check-in';
  const expected = nextWakeAt ? Date.parse(nextWakeAt) : NaN;
  if (Number.isFinite(expected)) {
    if (now < expected) return 'Sleeping';
    return now - expected > OFFLINE_AFTER_MS ? 'Offline' : 'Waking';
  }
  return now - Date.parse(lastSeenAt) > OFFLINE_AFTER_MS ? 'Offline' : 'Online';
}

export function timeAgo(timestamp: string, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 1000));
  if (!Number.isFinite(seconds)) return 'Unknown';
  if (seconds < 5) return 'Just now';
  if (seconds < 60) return seconds + ' seconds ago';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + (minutes === 1 ? ' minute ago' : ' minutes ago');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(hours / 24);
  return days + (days === 1 ? ' day ago' : ' days ago');
}

export function formatUptime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return Math.floor(seconds) + 's';
  if (minutes < 60) return minutes + 'm';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + 'h ' + minutes % 60 + 'm';
  return Math.floor(hours / 24) + 'd ' + hours % 24 + 'h';
}

export function wakeDifference(expectedAt: string, checkedInAt: string) {
  const difference = Date.parse(checkedInAt) - Date.parse(expectedAt);
  const seconds = Math.round(Math.abs(difference) / 1000);
  if (!seconds) return 'Within 1 second';
  const parts = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  const units = ['d', 'h', 'm', 's'];
  const duration = parts.map((value, index) => value ? value + units[index] : '').filter(Boolean).join(' ');
  if (difference < -OFFLINE_AFTER_MS) return duration + ' early · possible reset or early wake';
  if (difference > OFFLINE_AFTER_MS) return duration + ' late · overdue check-in';
  return duration + (difference < 0 ? ' early' : ' late');
}
