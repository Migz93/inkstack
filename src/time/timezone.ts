import type { GlobalSettings } from '../types.js';

export function resolveAppTimezone(settings: Pick<GlobalSettings, 'timezone'>): string | undefined {
  const timezone = typeof settings.timezone === 'string' ? settings.timezone.trim() : undefined;
  if (!timezone || timezone === 'auto') return undefined;
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export function resolveAppLocale(settings: Pick<GlobalSettings, 'locale'>): string | undefined {
  const locale = typeof settings.locale === 'string' ? settings.locale.trim() : undefined;
  if (!locale || locale === 'auto') return undefined;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(locale)[0];
  } catch {
    return undefined;
  }
}
