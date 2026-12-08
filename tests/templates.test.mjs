import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';

test('the renderer replaces a disconnected browser once for concurrent callers', async t => {
  const { initializePlaywright, renderScreen, shutdownPlaywright } = await import('../dist/render/playwright.js');
  t.after(shutdownPlaywright);
  const launch = t.mock.method(chromium, 'launch', chromium.launch.bind(chromium));
  const first = await initializePlaywright();
  await first.close();
  const [second, shared] = await Promise.all([initializePlaywright(), initializePlaywright()]);
  assert(second.isConnected());
  assert.notEqual(second, first);
  assert.equal(second, shared);
  const shutdown = shutdownPlaywright();
  await assert.rejects(renderScreen('unused', {}), /Renderer is shutting down/);
  await shutdown;
  assert.equal(launch.mock.callCount(), 2);
});

test('Calendar views honor local days, timing options and literal event titles', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'America/Los_Angeles', locale: 'fr-FR' });
  await page.clock.setFixedTime(new Date('2026-11-01T17:00:00Z'));
  const html = await readFile('src/templates/calendar/calendar.html', 'utf8');
  await page.setContent(html);
  const events = [
    { title: 'Coffee & <cake>', allDay: true, start: '2026-11-01', end: '2026-11-02' },
    { title: 'Ends at midnight', allDay: false, start: '2026-11-02T06:00:00Z', end: '2026-11-02T08:00:00Z' },
  ];

  const render = (settings = {}) => page.evaluate(({ settings, events }) => {
    window.render({ templateSettings: settings, sourceDataBySlot: { calendars: [events] } });
  }, { settings, events });

  for (const days of [5, 7, 14, 35]) {
    await render({ viewMode: 'day_' + days });
    assert.equal(await page.locator('.day-grid-cell').count(), days);
    assert.equal(await page.locator('.event-title').allTextContents().then(titles =>
      titles.filter(title => title === 'Coffee & <cake>').length), 1);
    assert.equal(await page.getByText('Ends at midnight').count(), 1);
  }

  await render({ viewMode: 'month', showWeekdayHeader: false, showAllDay: false, showTimes: false });
  assert.equal(await page.locator('.day-cell').count(), 35);
  assert.equal(await page.locator('.weekday-header').count(), 0);
  assert.equal(await page.getByText('Coffee & <cake>').count(), 0);
  assert.equal(await page.locator('.event-time').count(), 0);
});

test('Calendar groups colour by feed and counts both capped and clipped events', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 800, height: 480 }, timezoneId: 'Europe/London', locale: 'en-GB',
  });
  await page.clock.setFixedTime(new Date('2026-11-27T12:00:00Z'));
  await page.setContent(await readFile('src/templates/calendar/calendar.html', 'utf8'));
  const feeds = [
    Array.from({ length: 8 }, (_, index) => ({
      title: 'Event ' + index, start: `2026-11-27T1${index}:00:00Z`,
      end: `2026-11-27T1${index}:30:00Z`, allDay: false, sourceName: 'Calendar', feedColour: 'red',
    })),
    [{ title: 'Another feed', start: '2026-11-27T10:30:00Z', end: '2026-11-27T11:00:00Z',
      allDay: false, sourceName: 'Calendar', feedColour: 'blue' }],
  ];
  const render = (settings = {}) => page.evaluate(({ feeds, settings }) => {
    window.render({ sourceDataBySlot: { calendars: feeds }, templateSettings: settings });
  }, { feeds, settings });

  await render();
  const calendar = page.locator('.calendar');
  assert.equal((await calendar.boundingBox()).height, 480);
  assert.equal(await calendar.locator('.day-grid-cell').count(), 7);
  assert.deepEqual(await calendar.locator('.month').allTextContents(), ['Nov', 'Dec']);
  const today = calendar.locator('.today');
  assert.equal(await today.locator('.day-number').textContent(), '27');
  assert.equal(await today.locator('.day-number').evaluate(day => getComputedStyle(day).backgroundColor), 'rgb(0, 0, 0)');
  const visibleEvents = today.locator('.event:visible');
  assert.equal(await visibleEvents.count(), 6);
  assert.equal(await visibleEvents.first().locator('.event-time').textContent(), '10:00');
  assert.equal(await visibleEvents.first().locator('.feed-mark').evaluate(mark => getComputedStyle(mark).backgroundColor), 'rgb(255, 0, 0)');
  assert.equal(await visibleEvents.nth(1).locator('.feed-mark').evaluate(mark => getComputedStyle(mark).backgroundColor), 'rgb(0, 0, 255)');
  const overflow = today.locator('.overflow-indicator');
  assert.equal(await overflow.textContent(), '+3 more');

  await render({ maxEventsPerDay: 20 });
  assert.equal(await visibleEvents.count(), 9);
  assert.equal(await overflow.isVisible(), false);
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--font-tiny', '36px');
    window.dispatchEvent(new Event('inkstack:layout-ready'));
  });
  const count = await visibleEvents.count();
  assert(count < 9);
  assert.equal(await overflow.textContent(), `+${9 - count} more`);
  assert(await today.locator('.events-list').evaluate(list => {
    const bottom = list.getBoundingClientRect().bottom;
    return [...list.querySelectorAll('.event:not([hidden]), .overflow-indicator')].every(item =>
      item.getBoundingClientRect().bottom <= bottom);
  }));

  await page.evaluate(() => document.documentElement.style.removeProperty('--font-tiny'));
  await render({ showFeedColours: false, maxEventsPerDay: 2 });
  assert.equal(await today.locator('.feed-mark').count(), 0);
  assert.equal(await visibleEvents.count(), 2);
  assert.equal(await overflow.textContent(), '+7 more');
  await render({ viewMode: 'day_35', showWeekdayHeader: false });
  assert.deepEqual(await calendar.locator('.month').allTextContents(), ['Nov', 'Dec']);
  assert.equal(await calendar.locator('.weekday').count(), 0);
});

test('Larger calendar event text fits busy rolling and monthly layouts at both panel sizes', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'UTC', locale: 'en-GB' });
  await page.route('**/*', route => route.abort());
  await page.clock.setFixedTime(new Date('2026-05-15T08:00:00Z'));
  await page.setContent(await readFile('src/templates/calendar/calendar.html', 'utf8'));
  const events = Array.from({ length: 8 }, (_, index) => ({
    title: 'Appointment with a long event title ' + index,
    start: `2026-05-15T1${index}:00:00Z`,
    end: `2026-05-15T1${index}:30:00Z`,
    feedColour: 'blue',
  }));

  for (const [width, height, tinyFont] of [[800, 480, 17], [1600, 1200, 16]]) {
    await page.setViewportSize({ width, height });
    for (const viewMode of ['day_7', 'month']) {
      const render = eventTextSize => page.evaluate(({ events, eventTextSize, viewMode, tinyFont }) => {
        window.render({
          templateSettings: { viewMode, eventTextSize, timeFormat: 'h12' },
          sourceDataBySlot: { calendars: [events] },
        });
        document.documentElement.style.setProperty('--font-tiny', tinyFont + 'px');
        window.dispatchEvent(new Event('inkstack:layout-ready'));
        const list = document.querySelector('.today .events-list');
        const rows = [...list.querySelectorAll('.event:not([hidden])')];
        const time = list.querySelector('.event-time');
        const title = list.querySelector('.event-title');
        const counter = list.querySelector('.overflow-indicator');
        return {
          count: rows.length,
          counter: counter.hidden ? null : counter.textContent,
          timeSize: parseFloat(getComputedStyle(time).fontSize),
          titleSize: parseFloat(getComputedStyle(title).fontSize),
          titleWeight: getComputedStyle(title).fontWeight,
          timeFits: time.scrollWidth <= time.clientWidth,
          rowsFit: rows.every(row => row.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom),
        };
      }, { events, eventTextSize, viewMode, tinyFont });

      const standard = await render('standard');
      assert.deepEqual(await render(undefined), standard);
      assert.deepEqual(await render('unknown'), standard);
      const larger = await render('larger');
      const layout = `${width} × ${height}, ${viewMode}`;
      assert(larger.timeSize >= standard.timeSize * 1.3, layout);
      assert(larger.titleSize > standard.titleSize && larger.titleWeight === '600', layout);
      assert(larger.timeFits && larger.rowsFit, layout);
      assert(larger.count > 0 && larger.count <= 6, layout);
      assert.equal(larger.counter, `+${events.length - larger.count} more`, layout);
    }
  }
});

test('Hub combines a photo, clock, weather and display options', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const html = await readFile('src/templates/hub/hub.html', 'utf8');
  await page.setContent(html);
  await page.evaluate(() => window.render({
    templateSettings: {
      panelPosition: 'left', displayMode: 'compact', showHumidity: true, showWindSpeed: true,
      showWindDirection: true, imageFit: 'contain', showDate: false, timeFormat: 'h24',
    },
    sourceDataBySlot: {
      clock: { now: '2026-01-01T17:24:00Z', timezone: 'UTC' },
      image: { imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+l5k0AAAAASUVORK5CYII=' },
      weather: { temperature: 14, status: 'Clouds', windSpeed: 12, windDirection: 90, humidity: 68 },
    },
  }));
  const background = page.locator('.background-image img');
  assert.equal(await background.count(), 1);
  assert.equal(await background.evaluate(image => getComputedStyle(image).objectFit), 'cover');
  assert.equal(await page.locator('.panel.left.compact').count(), 1);
  assert.equal(await page.locator('.time').textContent(), '17:24');
  assert.equal(await page.locator('.date').count(), 0);
  assert.match(await page.locator('.weather-details').textContent(), /68% humidity.*Wind: 12.*90°/);
});

test('Hub keeps the daily bar compact and fits clock and weather across display sizes', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 480 }, locale: 'en-GB' });
  await page.setContent(await readFile('src/templates/hub/hub.html', 'utf8'));
  await page.addStyleTag({ content: 'html, body { height: 100%; }' });
  const weather = { temperature: 10, status: 'Overcast', windSpeed: 12, windDirection: 90, humidity: 68 };
  const render = (settings, data = weather) => page.evaluate(({ settings, data }) => {
    window.render({
      templateSettings: settings,
      sourceDataBySlot: {
        clock: { now: '2026-11-27T12:00:00Z', timezone: 'UTC' },
        weather: data,
      },
    });
  }, { settings, data });

  await render({ displayMode: 'compact', showTime: false });
  const panel = page.locator('.panel.bottom');
  const date = page.locator('.date');
  const status = page.locator('.weather-status');
  const fontSize = element => element.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
  assert.equal(await date.textContent(), 'Friday 27 November');
  assert.equal(await page.locator('.time').count(), 0);
  const panelBounds = await panel.boundingBox();
  assert.equal(panelBounds.height, 54);
  const dateSize = await fontSize(date);
  assert.equal(await fontSize(status), dateSize);
  const temperature = page.locator('.temperature');
  assert((await fontSize(temperature)) - dateSize < 5);
  const panelCenter = panelBounds.y + panelBounds.height / 2;
  for (const item of [date, temperature, status]) {
    const bounds = await item.boundingBox();
    assert(Math.abs(bounds.y + bounds.height / 2 - panelCenter) < 0.5);
  }

  const dailyWeather = {
    ...weather, temperatureUnit: '°C', windSpeedUnit: 'km/h', forecast: { low: 8.1, high: 12.2, status: 'Rain' },
  };
  await render({ displayMode: 'compact', showTime: false, weatherMode: 'today', showWindSpeed: true }, dailyWeather);
  const forecastTemperatures = temperature.locator('.forecast-temperature');
  assert.deepEqual(await forecastTemperatures.allTextContents(), ['Low 8°C', 'High 12°C']);
  const lowBox = await forecastTemperatures.first().boundingBox();
  const highBox = await forecastTemperatures.last().boundingBox();
  assert(lowBox.x + lowBox.width < highBox.x);
  assert.equal(lowBox.y, highBox.y);
  assert.equal(await status.textContent(), 'Rain');
  assert.equal(await page.locator('.weather-details').count(), 0);
  assert.equal((await panel.boundingBox()).height, 54);
  await render({ showWindSpeed: true }, dailyWeather);
  assert.equal(await temperature.textContent(), '10°C');
  assert.equal(await forecastTemperatures.count(), 0);
  assert.equal(await page.locator('.weather-details').textContent(), 'Wind: 12 km/h');
  await render({ showDate: false, showTime: false, weatherMode: 'today' }, {
    ...weather, temperatureUnit: '°F', forecast: { high: 32 },
  });
  assert.deepEqual(await forecastTemperatures.allTextContents(), ['High 32°F']);
  assert.equal(await status.count(), 0);

  const detailed = {
    displayMode: 'compact', timeFormat: 'h12', showHumidity: true, showWindSpeed: true, showWindDirection: true,
  };
  for (const [width, height] of [[600, 400], [1600, 1200]]) {
    await page.setViewportSize({ width, height });
    for (const layout of [{}, { panelPosition: 'left' }, { panelEnabled: false }]) {
      await render({ ...detailed, ...layout }, { ...weather, status: 'Thunderstorm with Hail' });
      assert.match(await page.locator('.time').textContent(), /12:00/);
      assert.equal(await page.locator('.weather-status').textContent(), 'Thunderstorm with Hail');
      assert.match(await page.locator('.weather-details').textContent(), /68% humidity.*Wind: 12.*90°/);
      for (const selector of ['.time', '.date', '.temperature', '.weather-status', '.weather-details']) {
        const box = await page.locator(selector).boundingBox();
        assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
      }
      const clock = await page.locator('.datetime-block').boundingBox();
      const conditions = await page.locator('.weather-block').boundingBox();
      assert(clock.x + clock.width <= conditions.x || clock.y + clock.height <= conditions.y);
    }
  }

  await render({ showDate: false, showTime: false, showTemp: false, showStatus: false });
  assert.equal(await page.locator('.panel, .weather-block').count(), 0);
  await render({ showDate: false, showTime: false, showHumidity: true }, { temperature: null, status: '', humidity: 0 });
  assert.equal(await page.locator('.temperature, .weather-status').count(), 0);
  assert.equal(await page.locator('.weather-details').textContent(), '0% humidity');
});

test('Hub lays photo pairs across the short side and fits a single remaining photo', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } });
  await page.setContent(await readFile('src/templates/hub/hub.html', 'utf8'));
  await page.addStyleTag({ content: 'html, body { height: 100%; }' });
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const photo = { imageDataUrl: canvas.toDataURL() };
    window.render({ sourceDataBySlot: { image: { photos: [photo, photo] } } });
  });
  const photos = page.locator('.background-image img');
  assert.equal(await photos.count(), 2);
  assert.deepEqual(await photos.nth(0).boundingBox(), { x: 0, y: 0, width: 400, height: 480 });
  assert.deepEqual(await photos.nth(1).boundingBox(), { x: 400, y: 0, width: 400, height: 480 });
  await page.setViewportSize({ width: 480, height: 800 });
  assert.deepEqual(await photos.nth(0).boundingBox(), { x: 0, y: 0, width: 480, height: 400 });
  assert.deepEqual(await photos.nth(1).boundingBox(), { x: 0, y: 400, width: 480, height: 400 });
  await photos.nth(0).evaluate(photo => photo.remove());
  assert.deepEqual(await photos.boundingBox(), { x: 0, y: 0, width: 480, height: 800 });
  assert.equal(await photos.evaluate(photo => getComputedStyle(photo).objectFit), 'contain');
});


test('Full Frame honors the chosen fit even when the source prefers contain', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const html = await readFile('src/templates/full_frame/full_frame.html', 'utf8');
  for (const [imageFit, prefersContain, expected] of [
    ['auto', true, 'contain'], ['fill', true, 'cover'], ['auto', false, 'cover'], ['fit', false, 'contain'],
  ]) {
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });
    const setup = `<script>
      const canvas = document.createElement('canvas');
      canvas.width = 40;
      canvas.height = 60;
      window.__INKSTACK_DATA__ = { image: { photos: [{ imageDataUrl: canvas.toDataURL() }],
        fit: ${prefersContain ? "'contain'" : 'undefined'} } };
      window.__INKSTACK_SETTINGS__ = { imageFit: ${JSON.stringify(imageFit)} };
    </script>`;
    await page.setContent(html.replace('</head>', setup + '</head>'));
    const fit = await page.locator('img').evaluate(async image => {
      await image.decode();
      window.dispatchEvent(new Event('inkstack:layout-ready'));
      return getComputedStyle(image).objectFit;
    });
    assert.equal(fit, expected);
  }
});
