export interface DailyWake {
  time: string;
  timezone: string;
}

const minute = 60_000;
const day = 24 * 60 * minute;

export function dailyWakeDelay({ time, timezone }: DailyWake, now = Date.now()): number {
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  function wallClock(timestamp: number) {
    const parts = Object.fromEntries(local.formatToParts(timestamp).map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  }

  const today = Math.floor(wallClock(now) / day) * day;
  const [hours, minutes] = time.split(':').map(Number);
  for (const date of [today, today + day, today + 2 * day]) {
    const requested = date + (hours * 60 + minutes) * minute;
    // Sample both sides of the date to get the offsets surrounding a clock change.
    const candidates = [requested - day, requested, requested + day].map(sample =>
      requested - (wallClock(sample) - sample),
    );
    const matching = candidates.filter(candidate => wallClock(candidate) === requested);
    // Run once on a repeated hour. On a missing hour, move forward by the clock change.
    const target = matching.length ? Math.min(...matching)
      : Math.min(...candidates.filter(candidate => wallClock(candidate) > requested));
    if (Number.isFinite(target) && target > now) {
      return Math.max(60, Math.ceil((target - now) / minute) * 60);
    }
  }

  return 24 * 3600;
}
