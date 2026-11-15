// iCal URL Calendar Provider
// Returns normalized CalendarEvent[]

import ICAL from 'ical.js';

export async function fetchData(config, instanceName) {
  const { url } = config;

  const response = await fetch(url, {
    headers: { 'User-Agent': 'InkStack/1.0' },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch calendar: ${response.status}`);
  }

  const icsText = await response.text();
  const jcalData = ICAL.parse(icsText);
  const comp = new ICAL.Component(jcalData);
  const vevents = comp.getAllSubcomponents('vevent');

  const now = new Date();
  const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const events = [];

  for (const vevent of vevents) {
    const event = new ICAL.Event(vevent);

    // Handle recurring events
    if (event.isRecurring()) {
      const iterator = event.iterator();
      let next;
      let count = 0;
      const maxOccurrences = 100;

      while ((next = iterator.next()) && count < maxOccurrences) {
        const occurrence = next.toJSDate();

        if (occurrence > thirtyDaysFromNow) break;
        if (occurrence < thirtyDaysAgo) {
          count++;
          continue;
        }

        const duration = event.duration;
        const endTime = new Date(occurrence.getTime() + (duration ? duration.toSeconds() * 1000 : 0));

        events.push({
          title: event.summary || 'Untitled',
          start: occurrence.toISOString(),
          end: endTime.toISOString(),
          allDay: isAllDay(event),
          sourceName: instanceName,
          uid: event.uid,
        });

        count++;
      }
    } else {
      // Non-recurring event
      const startDate = event.startDate?.toJSDate();
      const endDate = event.endDate?.toJSDate();

      if (!startDate) continue;
      if (startDate > thirtyDaysFromNow || (endDate && endDate < thirtyDaysAgo)) continue;

      events.push({
        title: event.summary || 'Untitled',
        start: startDate.toISOString(),
        end: endDate?.toISOString() || startDate.toISOString(),
        allDay: isAllDay(event),
        sourceName: instanceName,
        uid: event.uid,
      });
    }
  }

  // Sort by start time
  events.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  return events;
}

function isAllDay(event) {
  const start = event.startDate;
  if (!start) return false;
  return start.isDate;
}
