import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import { parseCalendar } from '../src/providers/ical_url/ical_url.js';
import { fetchData as fetchMeteo, fetchForecast as forecastMeteo } from '../src/providers/openmeteo/openmeteo.js';
import { fetchData as fetchWeatherMap, fetchForecast as forecastWeatherMap } from '../src/providers/openweathermap/openweathermap.js';
import { fetchData as fetchFolder, selectPhotos } from '../src/providers/folder_source/folder_source.js';
import { fetchData as fetchTime } from '../src/providers/system_time/system_time.js';
import { resolveProviderConfig } from '../dist/plugins/providerConfig.js';
import { testConnection as testSmb } from '../src/providers/smb_folder/smb_folder.js';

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

test('iCal keeps detached instances when a filtered calendar omits the master', () => {
  const calendar = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Inkstack//Fixture//EN',
    'BEGIN:VEVENT', 'UID:detached', 'RECURRENCE-ID:20260403T090000Z',
    'DTSTART:20260403T150000Z', 'DTEND:20260403T160000Z', 'SUMMARY:Moved', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:detached', 'RECURRENCE-ID:20260404T090000Z',
    'DTSTART:20260404T090000Z', 'STATUS:CANCELLED', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  assert.deepEqual(parseCalendar(calendar, 'Fixture', new Date('2026-04-01T12:00:00Z')), [{
    title: 'Moved', start: '2026-04-03T15:00:00.000Z', end: '2026-04-03T16:00:00.000Z',
    allDay: false, sourceName: 'Fixture', uid: 'detached',
  }]);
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
    temperature: 61, temperatureUnit: '°F', humidity: 70, status: 'Overcast', windSpeed: 8, windSpeedUnit: 'mph', windDirection: 90,
  });
  assert.deepEqual(await fetchWeatherMap({ apiKey: 'fixture', lat: 0, lon: 0 }), {
    temperature: 12, temperatureUnit: '°C', humidity: 65, status: 'Clouds', windSpeed: 7.2, windSpeedUnit: 'km/h', windDirection: 180,
  });
  assert.equal(mock.mock.callCount(), 2);
});

test('Open-Meteo reports heavy thunderstorms and preserves heavy hail', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    current: { weather_code: 97 }, daily: { weather_code: [99] },
  }));
  const config = { lat: 0, lon: 0, units: 'metric' };
  assert.equal((await fetchMeteo(config)).status, 'Heavy Thunderstorm');
  assert.equal((await forecastMeteo(config)).forecast.status, 'Thunderstorm with Heavy Hail');
});

test('weather providers keep missing values distinct from zero', async t => {
  t.mock.method(globalThis, 'fetch', async url => Response.json(
    new URL(url).hostname === 'api.open-meteo.com'
      ? { current: { temperature_2m: 0, relative_humidity_2m: null, weather_code: null } }
      : { main: { temp: null, humidity: 0 }, wind: { speed: 0 } },
  ));
  const meteo = await fetchMeteo({ lat: 0, lon: 0 });
  assert.equal(meteo.temperature, 0);
  assert.equal(meteo.humidity, undefined);
  assert.equal(meteo.status, undefined);

  const weatherMap = await fetchWeatherMap({ lat: 0, lon: 0, apiKey: 'fixture', units: 'imperial' });
  assert.equal(weatherMap.temperature, undefined);
  assert.equal(weatherMap.temperatureUnit, '°F');
  assert.equal(weatherMap.humidity, 0);
  assert.equal(weatherMap.windSpeed, 0);
  assert.equal(weatherMap.windSpeedUnit, 'mph');
  assert.equal(weatherMap.windDirection, undefined);
});

test('today forecasts use the weather location’s local day and requested units', async t => {
  let now = Date.parse('2026-11-27T17:30:00Z');
  t.mock.method(Date, 'now', () => now);
  const sample = (time, temp, main) => ({ dt: Date.parse(time) / 1000, main: { temp }, weather: [{ main }] });
  t.mock.method(globalThis, 'fetch', async url => {
    const request = new URL(url);
    if (request.hostname === 'api.open-meteo.com') {
      assert.equal(request.searchParams.get('timezone'), 'auto');
      assert.equal(request.searchParams.get('forecast_days'), '1');
      assert.equal(request.searchParams.get('daily'), 'temperature_2m_min,temperature_2m_max,weather_code');
      assert.equal(request.searchParams.has('current'), false);
      return Response.json({
        daily: { temperature_2m_min: [8], temperature_2m_max: [12], weather_code: [63] },
      });
    }
    assert.equal(request.pathname, '/data/2.5/forecast');
    assert.equal(request.searchParams.get('units'), 'imperial');
    return Response.json({
      city: { timezone: 7200 },
      list: [
        sample('2026-11-26T21:00:00Z', 30, 'Snow'),
        sample('2026-11-27T15:00:00Z', 55, 'Clear'),
        sample('2026-11-27T18:00:00Z', 48, 'Clouds'),
        sample('2026-11-27T21:00:00Z', 44, 'Rain'),
        sample('2026-11-27T22:00:00Z', 36, 'Snow'),
      ],
    });
  });
  assert.deepEqual(await forecastMeteo({ lat: 0, lon: 0 }), {
    temperatureUnit: '°C', forecast: { low: 8, high: 12, status: 'Rain' },
  });
  const config = { lat: 0, lon: 0, apiKey: 'fixture', units: 'imperial' };
  assert.deepEqual(await forecastWeatherMap(config), {
    temperatureUnit: '°F', forecast: { low: 44, high: 48, status: 'Rain' },
  });
  now = Date.parse('2026-11-28T22:00:00Z');
  assert.deepEqual((await forecastWeatherMap(config)).forecast, { low: undefined, high: undefined, status: undefined });
});

test('folder rotation is per source and URL images are validated and bounded', async t => {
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

  const image = PNG.sync.write(new PNG({ width: 2, height: 2 }));
  let body = image;
  let contentLength;
  t.mock.method(globalThis, 'fetch', async () => new Response(body, {
    headers: { 'Content-Type': 'image/png', ...(contentLength && { 'Content-Length': contentLength }) },
  }));
  const { fetchData } = await import('../src/providers/url_image/url_image.js');
  const url = 'https://example.invalid/photo.png';
  const photo = await fetchData({ url }, 'Fixture');
  assert.equal(photo.imageDataUrl, 'data:image/png;base64,' + image.toString('base64'));
  body = Buffer.from('invalid payload');
  await assert.rejects(fetchData({ url }, 'Fixture'), /signature/);
  contentLength = String(32 * 1024 * 1024 + 1);
  await assert.rejects(fetchData({ url }, 'Fixture'), /exceeds 32 MiB/);
});

test('folder photo selection matches screen orientation and consumes distinct pairs', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-album-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const writePng = (name, width, height) => writeFile(path.join(directory, name), PNG.sync.write(new PNG({ width, height })));
  await writePng('a.png', 8, 12);
  await writePng('b.png', 12, 8);
  await writePng('c.png', 8, 12);
  await writePng('d.png', 8, 8);
  await writeFile(path.join(directory, 'corrupt.png'), '');
  const options = { path: directory, rotationMode: 'alpha' };
  const pick = async (mode, orientation, screenId) => {
    const result = await selectPhotos(options, 'Album', 'shared', { mode, orientation, screenId });
    return { ...result, photos: result.photos.map(photo => path.basename(photo.imageLocalPath)) };
  };

  assert.deepEqual(await pick('smart', 'landscape', 'first'), { photos: ['a.png', 'c.png'] });
  assert.deepEqual(await pick('smart', 'landscape', 'first'), { photos: ['b.png'] });
  assert.deepEqual(await pick('smart', 'landscape', 'second'), { photos: ['a.png', 'c.png'] });
  assert.deepEqual(await pick('smart', 'landscape', 'first'), { photos: ['d.png'], fit: 'contain' });
  assert.deepEqual(await pick('smart', 'landscape', 'first'), { photos: ['a.png', 'c.png'] });
  assert.deepEqual(await pick('smart', 'portrait', 'portrait'), { photos: ['a.png'] });
  assert.deepEqual(await pick('smart', 'portrait', 'portrait'), { photos: ['b.png'], fit: 'contain' });
  assert.deepEqual(await pick('match_screen', 'landscape', 'strict'), { photos: ['b.png'] });
  await rm(path.join(directory, 'b.png'));
  assert.deepEqual(await pick('match_screen', 'landscape', 'strict'), { photos: [] });
  await writePng('b.png', 8, 12);
  assert.deepEqual(await pick('match_screen', 'landscape', 'strict'), { photos: [] });
});

test('folder photo selection pairs squares on rectangular screens and fits a lone square', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-square-photos-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const first = path.join(directory, 'first.png');
  const second = path.join(directory, 'second.png');
  const square = PNG.sync.write(new PNG({ width: 8, height: 8 }));
  await writeFile(first, square);
  const config = { path: directory, rotationMode: 'alpha' };
  const pick = (orientation, mode = 'smart') =>
    selectPhotos(config, 'Squares', 'square-album', { mode, orientation, screenId: orientation });
  const photo = imageLocalPath => ({ imageLocalPath, sourceName: 'Squares' });
  assert.deepEqual(await pick('landscape'), { photos: [photo(first)], fit: 'contain' });
  await writeFile(second, square);
  assert.deepEqual(await pick('landscape'), { photos: [photo(second), photo(first)] });
  assert.deepEqual(await pick('portrait'), { photos: [photo(first), photo(second)] });
  assert.deepEqual(await pick('square'), { photos: [photo(first)] });
  assert.deepEqual(await pick('landscape', 'match_screen'), { photos: [] });
});

test('folder photo selection follows JPEG camera rotation metadata', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-rotated-photo-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 12, height: 8 } });
  const image = await page.screenshot({ type: 'jpeg' });
  // Inject an EXIF orientation of 6 into a landscape JPEG to make it visibly portrait.
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  const file = path.join(directory, 'rotated.jpg');
  await writeFile(file, Buffer.concat([image.subarray(0, 2), exif, image.subarray(2)]));
  const options = { path: directory, rotationMode: 'alpha' };
  const request = { screenId: 'portrait', mode: 'match_screen', orientation: 'portrait' };
  assert.deepEqual((await selectPhotos(options, 'Album', 'rotated', request)).photos, [
    { imageLocalPath: file, sourceName: 'Album' },
  ]);
  assert.deepEqual((await selectPhotos(options, 'Album', 'rotated', { ...request, orientation: 'landscape' })).photos, []);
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

test('SMB connection validates server and share paths before opening the network', async () => {
  const config = { server: 'photos.example', share: 'album', username: 'reader', password: 'fixture' };
  await assert.rejects(testSmb({ ...config, server: 'smb://photos.example/album' }), /server hostname/);
  await assert.rejects(testSmb({ ...config, share: 'one/two' }), /share name/);
  await assert.rejects(testSmb({ ...config, folder: 'one/../two' }), /subfolder/);
  await assert.rejects(testSmb({ ...config, password: '' }), /username and password/);
});

test('provider defaults ignore inherited properties with the same name', () => {
  const manifest = { id: 'fixture', fields: [{ id: 'toString', label: 'Label', type: 'string', default: 'default' }] };
  assert.deepEqual(resolveProviderConfig(manifest, {}), { config: { toString: 'default' } });
  assert.deepEqual(resolveProviderConfig(manifest, { toString: 'explicit' }), { config: { toString: 'explicit' } });
});

test('plugin registration retains the first provider and template with a given ID', async () => {
  const registry = await import('../dist/plugins/registry.js');
  for (const [type, register, lookup] of [
    ['provider', registry.registerProviderPlugin, registry.getProviderPlugin],
    ['template', registry.registerTemplatePlugin, registry.getTemplatePlugin],
  ]) {
    const builtIn = { id: 'registry_fixture', type, isBuiltIn: true };
    register(builtIn);
    register({ ...builtIn, isBuiltIn: false });
    assert.equal(lookup(builtIn.id), builtIn);
  }
});

test('provider manifests reject reserved credential property names', async () => {
  const { validateProviderManifest } = await import('../dist/plugins/validateManifest.js');
  const manifest = { id: 'fixture', name: 'Fixture', description: '', version: '1', category: 'custom' };
  for (const id of ['__proto__', 'constructor', 'prototype']) {
    const result = validateProviderManifest({ ...manifest, fields: [{ id, label: 'Key', type: 'secret' }] });
    assert.equal(result.valid, false);
  }
  assert.equal(validateProviderManifest({
    ...manifest, fields: [{ id: 'password', label: 'Key', type: 'secret' }],
  }).valid, true);
});
