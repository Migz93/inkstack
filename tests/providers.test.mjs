import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { parseCalendar } from '../src/providers/ical_url/ical_url.js';
import { fetchData as fetchMeteo } from '../src/providers/openmeteo/openmeteo.js';
import { fetchData as fetchWeatherMap } from '../src/providers/openweathermap/openweathermap.js';
import { fetchData as fetchFolder } from '../src/providers/folder_source/folder_source.js';
import { fetchData as fetchTime } from '../src/providers/system_time/system_time.js';
import { resolveProviderConfig } from '../dist/plugins/providerConfig.js';

test('iCal expands longstanding recurrence, cancellations, moves and all-day dates', () => {
  const calendar = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Inkstack//Fixture//EN',
    'BEGIN:VEVENT', 'UID:daily', 'DTSTART:20200101T090000Z', 'DURATION:PT1H',
    'RRULE:FREQ=DAILY', 'SUMMARY:Daily', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:daily', 'RECURRENCE-ID:20260402T090000Z',
    'DTSTAMP:20260329T000000Z', 'STATUS:CANCELLED', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:daily', 'RECURRENCE-ID:20260403T090000Z',
    'DTSTART:20260403T150000Z', 'DURATION:PT45M', 'SUMMARY:Moved', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:holiday', 'DTSTART;VALUE=DATE:20260503',
    'DTEND;VALUE=DATE:20260505', 'SUMMARY:Holiday', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const events = parseCalendar(calendar, 'Fixture', new Date('2026-04-01T12:00:00Z'));
  assert(events.some(event => event.start === '2026-04-01T09:00:00.000Z'));
  assert(!events.some(event => event.start.startsWith('2026-04-02')));
  assert.deepEqual(events.filter(event => event.start.startsWith('2026-04-03')).map(event => event.title), ['Moved']);
  assert.deepEqual(events.find(event => event.title === 'Holiday'), {
    title: 'Holiday', start: '2026-05-03', end: '2026-05-05', allDay: true,
    sourceName: 'Fixture', uid: 'holiday',
  });
});

test('weather providers send the correct units and return normalized conditions', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => {
    const request = new URL(url);
    assert.equal(request.searchParams.get('latitude') ?? request.searchParams.get('lat'), '0');
    if (request.hostname === 'api.open-meteo.com') {
      assert.equal(request.searchParams.get('temperature_unit'), 'fahrenheit');
      assert.equal(request.searchParams.get('wind_speed_unit'), 'mph');
      return Response.json({
        current: { temperature_2m: 61, relative_humidity_2m: 70, weather_code: 3, wind_speed_10m: 8, wind_direction_10m: 90 },
      });
    }
    assert.equal(request.hostname, 'api.openweathermap.org');
    assert.equal(request.searchParams.get('units'), 'metric');
    return Response.json({
      main: { temp: 12, humidity: 65 }, weather: [{ main: 'Clouds' }], wind: { speed: 2, deg: 180 },
    });
  });
  assert.deepEqual(await fetchMeteo({ lat: 0, lon: 0, units: 'imperial' }), {
    temperature: 61, humidity: 70, status: 'Overcast', windSpeed: 8, windDirection: 90,
  });
  assert.deepEqual(await fetchWeatherMap({ apiKey: 'fixture', lat: 0, lon: 0 }), {
    temperature: 12, humidity: 65, status: 'Clouds', windSpeed: 7.2, windDirection: 180,
  });
  assert.equal(mock.mock.callCount(), 2);
});

test('folder rotation is per source and remote images stay valid in the cache', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-providers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const nested = path.join(directory, 'nested');
  await mkdir(nested);
  await writeFile(path.join(nested, 'a.png'), '');
  await writeFile(path.join(nested, 'b.jpg'), '');
  await writeFile(path.join(directory, 'ignored.txt'), '');
  const next = async (rotationMode, id) =>
    path.basename((await fetchFolder({ path: directory, rotationMode }, id, id)).imageLocalPath);
  assert.equal(await next('alpha', 'first'), 'a.png');
  assert.equal(await next('alpha_reverse', 'second'), 'b.jpg');
  assert.equal(await next('alpha', 'first'), 'b.jpg');
  assert.equal(await next('alpha', 'first'), 'a.png');
  assert(['a.png', 'b.jpg'].includes(await next('random', 'third')));

  const previousConfig = process.env.CONFIG_DIR;
  process.env.CONFIG_DIR = directory;
  t.after(() => {
    if (previousConfig === undefined) delete process.env.CONFIG_DIR;
    else process.env.CONFIG_DIR = previousConfig;
  });
  const image = PNG.sync.write(new PNG({ width: 2, height: 2 }));
  let body = image;
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { headers: { 'Content-Type': 'image/png' } }));
  const { fetchData } = await import('../src/providers/url_image/url_image.js');
  const url = 'https://example.invalid/photo.png';
  const photo = await fetchData({ url }, 'Fixture');
  assert.deepEqual(await readFile(photo.imageLocalPath), image);
  body = Buffer.from('invalid payload');
  await assert.rejects(fetchData({ url }, 'Fixture'), /signature/);
  assert.deepEqual(await readFile(photo.imageLocalPath), image);
});

test('clock and configurable providers apply timezone, typed defaults, and zero values', async () => {
  const clock = await fetchTime({ timezone: 'Europe/Jersey' });
  assert.equal(clock.timezone, 'Europe/Jersey');
  assert(Number.isFinite(Date.parse(clock.now)));
  await assert.rejects(fetchTime({ timezone: 'Invalid/Timezone' }), /Invalid timezone/);

  const { default: manifest } = await import('../src/providers/openmeteo/manifest.json', { with: { type: 'json' } });
  assert.deepEqual(resolveProviderConfig(manifest, { lat: 0, lon: 0 }), {
    config: { lat: 0, lon: 0, units: 'metric' },
  });
  assert.match(resolveProviderConfig(manifest, { lat: '0', lon: 0 }).error, /Latitude/);
});
