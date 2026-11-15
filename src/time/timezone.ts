import type { GlobalSettings } from '../types.js';

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function resolveAppTimezone(settings: Pick<GlobalSettings, 'timezone'>): string | undefined {
  const timezone = settings.timezone?.trim();

  if (!timezone || timezone === 'auto') {
    return undefined;
  }

  if (!isValidTimezone(timezone)) {
    console.warn(`⚠️ Invalid configured timezone "${timezone}", falling back to system timezone`);
    return undefined;
  }

  return timezone;
}
