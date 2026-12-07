import ICAL from 'ical.js';

const DAY = 24 * 60 * 60 * 1000;
const MAX_OCCURRENCES = 200_000;

export async function fetchData({ url }, instanceName, _instanceId, signal) {
  const deadline = AbortSignal.timeout(30_000);
  const response = await fetch(url, {
    headers: { 'User-Agent': 'InkStack/1.0' },
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) throw new Error('Calendar returned HTTP ' + response.status);
  return parseCalendar(await response.text(), instanceName);
}

export function parseCalendar(text, sourceName, now = new Date()) {
  const calendar = new ICAL.Component(ICAL.parse(text));
  const components = calendar.getAllSubcomponents('vevent');
  const exceptionsByUid = new Map();
  const nextEvents = [];
  const start = new Date(now.getTime() - 8 * DAY);
  const end = new Date(now.getTime() + 42 * DAY);

  for (const component of components) {
    if (!component.hasProperty('recurrence-id')) continue;
    const exception = new ICAL.Event(component, { exceptions: [] });
    const exceptions = exceptionsByUid.get(exception.uid) ?? [];
    exceptions.push(exception);
    exceptionsByUid.set(exception.uid, exceptions);
  }

  const addEvent = (item, first, last) => {
    if (!first || item.component.getFirstPropertyValue('status') === 'CANCELLED') return;
    const allDay = first.isDate;
    const endDate = last ?? first;
    if (first.toJSDate() > end || endDate.toJSDate() < start) return;

    nextEvents.push({
      title: item.summary || 'Untitled',
      start: allDay ? first.toString() : first.toJSDate().toISOString(),
      end: allDay ? endDate.toString() : endDate.toJSDate().toISOString(),
      allDay,
      sourceName,
      uid: item.uid,
    });
  };

  const masterUids = new Set();
  for (const component of components) {
    if (component.hasProperty('recurrence-id')) continue;
    const uid = component.getFirstPropertyValue('uid');
    if (component.getFirstPropertyValue('status') === 'CANCELLED') {
      masterUids.add(uid);
      continue;
    }
    if (!component.hasProperty('dtstart')) continue;
    masterUids.add(uid);
    const exceptions = exceptionsByUid.get(uid) ?? [];
    const event = new ICAL.Event(component, { exceptions });
    if (!event.isRecurring()) {
      addEvent(event, event.startDate, event.endDate);
      continue;
    }

    const iterator = event.iterator();
    const matched = new Set();
    const cancelled = new Set(exceptions
      .filter(exception => exception.component.getFirstPropertyValue('status') === 'CANCELLED')
      .map(exception => exception.recurrenceId.toString()));
    let count = 0;
    for (let occurrence = iterator.next(); occurrence; occurrence = iterator.next()) {
      if (occurrence.toJSDate() > end) break;
      if (++count > MAX_OCCURRENCES) throw new Error('Calendar recurrence is too large to expand');
      if (cancelled.has(occurrence.toString())
        || cancelled.has(occurrence.convertToZone(ICAL.Timezone.utcTimezone).toString())) continue;
      const { item, startDate, endDate } = event.getOccurrenceDetails(occurrence);
      if (item !== event) matched.add(item);
      addEvent(item, startDate, endDate);
    }
    for (const exception of exceptions) {
      if (!matched.has(exception)) addEvent(exception, exception.startDate, exception.startDate && exception.endDate);
    }
  }

  // Filtered exports may include a moved instance without the series master.
  for (const [uid, exceptions] of exceptionsByUid) {
    if (masterUids.has(uid)) continue;
    for (const exception of exceptions) addEvent(exception, exception.startDate, exception.startDate && exception.endDate);
  }
  return nextEvents.sort((a, b) => a.start.localeCompare(b.start));
}
