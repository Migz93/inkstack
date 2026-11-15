import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';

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
  assert.equal(await page.locator('.background-image.contain img').count(), 1);
  assert.equal(await page.locator('.panel.left.compact').count(), 1);
  assert.equal(await page.locator('.time').textContent(), '17:24');
  assert.equal(await page.locator('.date').count(), 0);
  assert.match(await page.locator('.weather-details').textContent(), /68% humidity.*Wind: 12.*90°/);
});
