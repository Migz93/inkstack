import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

function coloredPng(width, height, color) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([...color, 255], i);
  return PNG.sync.write(png);
}

test('AI rotation, edits, context, limits and Full Frame work together without contacting OpenAI', { timeout: 45_000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'inkstack-ai-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = process.cwd();
  process.env.APP_DIR = root;
  await Promise.all([
    symlink(path.join(workspace, 'src/providers'), path.join(root, 'providers')),
    symlink(path.join(workspace, 'src/templates'), path.join(root, 'templates')),
    symlink(path.join(workspace, 'migrations'), path.join(root, 'migrations')),
    mkdir(path.join(root, 'photos')),
  ]);
  // Empty custom plugin directories are separate from the built-in plugin paths.
  const config = path.join(root, 'config');
  await mkdir(config);
  process.env.CONFIG_DIR = config;
  await Promise.all([
    writeFile(path.join(root, 'photos', 'a.png'), coloredPng(40, 20, [255, 0, 0])),
    writeFile(path.join(root, 'photos', 'b.png'), coloredPng(40, 20, [0, 0, 255])),
  ]);

  const { initializeDatabase, runMigrations, getDb, closeDatabase } = await import('../dist/db/db.js');
  const { discoverPlugins } = await import('../dist/plugins/discover.js');
  const { registerProviderPlugin, registerTemplatePlugin } = await import('../dist/plugins/registry.js');
  const { createSource, updateSource } = await import('../dist/db/repos/sourcesRepo.js');
  const { createDevice, updateDevice } = await import('../dist/db/repos/devicesRepo.js');
  const { createScreen, setScreenSourceLinks } = await import('../dist/db/repos/screensRepo.js');
  const { getAiConnection, listAiConnections, saveAiConnection } = await import('../dist/ai/connections.js');
  const { validateImageSource } = await import('../dist/ai/sourceValidation.js');
  const { resolveImageSource, photoSelection } = await import('../dist/ai/imageSources.js');
  const { generateScreen } = await import('../dist/generation/generateScreen.js');
  const { renderScreen, shutdownPlaywright } = await import('../dist/render/playwright.js');
  const { ensureDirectories } = await import('../dist/storage/paths.js');
  await ensureDirectories();
  initializeDatabase();
  t.after(closeDatabase);
  t.after(shutdownPlaywright);
  runMigrations();
  await discoverPlugins();

  const fixtureDay = '2026-12-06';
  const before = new Date('2026-12-05T12:00:00Z');
  const today = new Date(fixtureDay + 'T12:00:00Z');
  const tomorrow = new Date('2026-12-07T12:00:00Z');
  const fixture = path.join(root, 'test_context');
  await mkdir(fixture);
  await writeFile(path.join(fixture, 'test_context.js'), `
    export async function fetchData(config) {
      if (config.imageDataUrl) {
        if (globalThis.inkstackFixturePhotoFails) throw new Error('Fixture photo share unavailable');
        return { imageDataUrl: config.imageDataUrl };
      }
      if (config.holdWeather) await globalThis.inkstackFixtureHoldWeather?.();
      if (config.calendar && globalThis.inkstackFixtureCalendarFails) throw new Error('Fixture feed unavailable');
      return config.calendar ? [{ title: "Alex's birthday", start: "${fixtureDay}",
        end: "2026-12-07", allDay: true, uid: "birthday" },
        ...(config.secondDay ? [{ title: "Alex's birthday", start: "2026-12-07", end: "2026-12-08",
          allDay: true, uid: "second-birthday" }] : [])] :
        { status: "Fog", temperature: 8, temperatureUnit: "°C" };
    }
  `);
  registerProviderPlugin({ id: 'test_context', type: 'provider', path: fixture, enabled: true,
    isBuiltIn: false, manifest: { id: 'test_context', fields: [] } });

  const connectionConfig = { name: 'OpenAI fixture', apiKey: 'synthetic-ai-key',
    provider: 'openai', model: 'gpt-image-2.6-flare', quality: 'medium', monthlyLimit: 3 };
  const connection = saveAiConnection(connectionConfig);
  assert(!JSON.stringify(listAiConnections()).includes(connectionConfig.apiKey));
  assert(!getAiConnection(connection.id).api_key.includes(connectionConfig.apiKey));
  const base = createSource({ name: 'Photos', providerId: 'folder_source', category: 'image',
    config: { path: path.join(root, 'photos'), rotationMode: 'alpha' } });
  const reference = process.env.INKSTACK_TEST_SMB_HOST ? createSource({
    name: 'SMB fixture', providerId: 'smb_folder', category: 'image',
    config: { server: process.env.INKSTACK_TEST_SMB_HOST, share: 'photos', folder: 'Album #1',
      username: 'fixture', password: 'disposable-smb-test-pass', rotationMode: 'alpha' },
  }) : base;
  const calendar = createSource({ name: 'Birthdays', providerId: 'test_context', category: 'calendar', config: { calendar: true } });
  const weather = createSource({ name: 'Weather', providerId: 'test_context', category: 'weather' });
  const configForAi = { connectionId: connection.id, cadence: { interval: 1, unit: 'day' },
    prompts: [{ text: 'Paint {{calendar.title}} in {{weather.condition}}.', enabled: true }],
    calendarSourceId: calendar.id, weatherSourceId: weather.id };
  const remix = createSource({ name: 'Remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...configForAi, imageSourceId: reference.id } });
  const art = createSource({ name: 'Art', providerId: 'ai_artwork', category: 'image', config: configForAi });
  const rotation = createSource({ name: 'Rotation', providerId: 'image_rotation', category: 'image', config: {
    cadence: { interval: 1, unit: 'day' },
    choices: [{ sourceId: base.id, weight: 100 }, { sourceId: remix.id, weight: 0 }],
    events: [
      { calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: remix.id },
      { calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: art.id },
    ],
  } });
  assert('config' in validateImageSource(rotation.providerId, rotation.config, rotation.id));
  assert.match(validateImageSource(remix.providerId, { ...remix.config, imageSourceId: rotation.id }, remix.id).error, /reference itself/);

  const green = coloredPng(40, 60, [0, 255, 0]);
  let generatedPng = green;
  let rejectImage = false;
  let failCatalog = false;
  let holdImage;
  let imageStarted;
  let editPrompt = "Paint Alex's birthday in Fog.";
  const requests = t.mock.fn(async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer synthetic-ai-key');
    if (url.endsWith('/edits')) {
      const form = options.body;
      assert.equal(form.get('size'), '1024x1536');
      assert.equal(form.get('quality'), 'medium');
      assert.equal(form.get('prompt'), editPrompt);
      assert.equal(form.get('image[]').type, 'image/png');
    } else {
      assert.equal(url, 'https://api.openai.com/v1/images/generations');
      const body = JSON.parse(options.body);
      assert.equal(body.n, 1);
      assert([rejectImage ? 'Paint unavailable in Fog.' : "Paint Alex's birthday in Fog.", 'Draw today.', 'Draw an event.']
        .includes(body.prompt), body.prompt);
    }
    if (holdImage) {
      imageStarted?.();
      await holdImage;
    }
    options.signal.throwIfAborted();
    return rejectImage ? new Response('synthetic provider error body', { status: 503 }) :
      Response.json({
        data: [{ b64_json: generatedPng.toString('base64') }],
        usage: { input_tokens: url.endsWith('/edits') ? 490 : 40, output_tokens: 1132,
          input_tokens_details: { text_tokens: 40, image_tokens: url.endsWith('/edits') ? 450 : 0 } },
      });
  });
  const catalogRequests = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml') {
      assert.equal(options.headers, undefined, 'the public exchange rate feed receives no credential');
      return new Response("<Cube><Cube time='2026-12-04'><Cube currency='USD' rate='1.20'/><Cube currency='GBP' rate='0.90'/></Cube></Cube>");
    }
    if (url === 'https://api.openai.com/v1/models') {
      assert.equal(options.headers.Authorization, 'Bearer synthetic-ai-key');
      return Response.json({ data: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-3', 'gpt-6', 'gpt-image-1']
        .map(id => ({ id })) });
    }
    if (url === 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json') {
      assert.equal(options.headers, undefined, 'the public price catalog receives no credential');
      if (failCatalog) return new Response('', { status: 503 });
      return Response.json({ 'gpt-image-2.6-flare': { litellm_provider: 'openai', mode: 'image_generation',
        input_cost_per_token: 0.000005, input_cost_per_image_token: 0.000008, output_cost_per_image_token: 0.000031 } });
    }
    return requests(url, options);
  });

  const portrait = { screenId: 'portrait-fixture', orientation: 'portrait', mode: 'smart' };
  const resolve = (source, date, prepare = false) =>
    resolveImageSource(source, portrait, date, 'Europe/London', prepare ? new AbortController().signal : undefined);
  await resolve(rotation, before);
  assert.equal(requests.mock.callCount(), 0, 'reads only display images');
  await resolve(rotation, before, true);
  assert.equal(requests.mock.callCount(), 1, 'the birthday edit is prepared one day early');
  assert.equal((await resolve(rotation, before)).photos.length, 2, 'the upcoming edit does not display early');
  assert.match((await resolve(rotation, today)).imageDataUrl, /^data:image\/png;base64,/);
  const later = Date.now() + 360_000;
  const clock = t.mock.method(Date, 'now', () => later);
  globalThis.inkstackFixtureCalendarFails = true;
  try {
    await resolve(rotation, today, true);
    assert.match((await resolve(rotation, today)).imageDataUrl, /^data:image\/png;base64,/);
  } finally {
    delete globalThis.inkstackFixtureCalendarFails;
    clock.mock.restore();
  }
  assert.equal(requests.mock.callCount(), 1, 'the pre-generated edit survives a failed calendar refresh');
  assert.equal((await resolve(rotation, tomorrow)).photos.length, 2, 'the next day returns to normal rotation');

  await resolve(rotation, tomorrow, true);
  assert.equal(requests.mock.callCount(), 1, 'a zero-weight remix does not get called on a regular day');
  await resolve(art, today, true);
  assert.match((await resolve(art, today)).imageDataUrl, /^data:image\/png;base64,/);
  rejectImage = true;
  await resolve(art, tomorrow, true);
  await resolve(art, tomorrow, true);
  assert.match((await resolve(art, tomorrow)).imageDataUrl, /^data:image\/png;base64,/,
    'a failed request preserves the last successful artwork');
  assert.equal(listAiConnections()[0].requestsThisMonth, 3);
  assert.equal(listAiConnections()[0].costedRequestsThisMonth, 2);
  assert.equal(listAiConnections()[0].estimatedCostUsd, 0.074184, 'records the returned tokens at refreshed rates');
  assert.equal(catalogRequests.mock.calls.filter(call => call.arguments[0].startsWith('https://raw.githubusercontent.com/')).length, 1);
  await resolve(art, new Date('2026-12-08T12:00:00Z'), true);
  assert.equal(requests.mock.callCount(), 3, 'a failed request is charged to the monthly request limit once');
  assert.equal(getDb().prepare('SELECT error FROM ai_image_attempts WHERE source_id = ? AND error IS NOT NULL').get(art.id).error,
    'OpenAI image request failed (HTTP 503)');

  const device = createDevice({ name: 'Panels' });
  const screen = createScreen({ name: 'Full Frame', deviceId: device.id, templateId: 'full_frame', width: 40, height: 60,
    einkProcessingEnabled: false });
  setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: base.id }]);
  const framed = await generateScreen(device, screen);
  assert.equal(framed.success, true, framed.error);
  const png = PNG.sync.read(framed.imageBuffer);
  const pixel = (x, y) => png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3).toString('hex');
  assert.notEqual(pixel(20, 15), pixel(20, 45), 'portrait shows two stacked originals');
  assert([pixel(20, 15), pixel(20, 45)].every(color => color === 'ff0000' || color === '0000ff'));
  assert.equal(photoSelection(screen).mode, 'smart');

  const customTemplate = 'custom-photo';
  await writeFile(path.join(fixture, customTemplate + '.html'), `<!doctype html><script>
    const image = window.__INKSTACK_DATA__.image;
    if (window.__INKSTACK_SETTINGS__.testRotation) {
      if (!image.imageDataUrl?.startsWith('data:image/png;base64,')) throw new Error('Rotation did not supply an embedded image');
    } else if (image.caption !== 'Keep this caption') throw new Error('Custom photo data was rewritten');
  </script>`);
  registerTemplatePlugin({ id: customTemplate, type: 'template', path: fixture, enabled: true,
    isBuiltIn: false, manifest: { id: customTemplate, slots: [{ slotId: 'image', category: 'image', min: 1, max: 1 }] } });
  await renderScreen(customTemplate, { device, screen, fontFamily: 'sans-serif', baseBodyFontPx: 16,
    templateSettings: {}, sourceDataBySlot: { image: { photos: [], caption: 'Keep this caption' } } });

  const customRotation = createSource({ name: 'Custom template rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [] } });
  const customScreen = createScreen({ name: 'Custom template', deviceId: device.id, templateId: customTemplate,
    width: 40, height: 60, templateSettings: { testRotation: true }, einkProcessingEnabled: false });
  setScreenSourceLinks(customScreen.id, [{ slotId: 'image', sourceId: customRotation.id }]);
  const customFrame = await generateScreen(device, customScreen);
  assert.equal(customFrame.success, true, customFrame.error);

  const paused = updateSource(base.id, { enabled: false });
  assert.equal(paused.enabled, false);
  assert.equal((await generateScreen(device, screen)).success, false, 'an empty frame does not publish');
  assert.equal(requests.mock.callCount(), 3);

  // The production UI makes authenticated edits through the same routes tested above.
  const { createServer } = await import('../dist/server/server.js');
  await symlink(path.join(workspace, 'ui'), path.join(root, 'ui'));
  // The session store starts a cleanup interval without a stop API.
  const setInterval = globalThis.setInterval;
  const intervals = [];
  const trackInterval = t.mock.method(globalThis, 'setInterval', (...args) => {
    const timer = setInterval(...args);
    intervals.push(timer);
    return timer;
  });
  let app;
  try {
    app = createServer();
  } finally {
    trackInterval.mock.restore();
  }
  t.after(() => intervals.forEach(clearInterval));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByLabel('Username').fill('fixture-admin');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-admin-password-123');
  await page.getByLabel('Confirm password').fill('synthetic-admin-password-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Sign in' }).waitFor();
  await page.getByLabel('Username').fill('fixture-admin');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-admin-password-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'AI Generation' }).click();
  await page.getByRole('heading', { name: 'OpenAI fixture' }).waitFor();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.getByLabel('Project API key').inputValue(), '');
  await page.getByRole('option', { name: 'gpt-image-3', exact: true }).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('option', { name: 'gpt-6', exact: true }).count(), 0);
  await page.getByText(/Estimated output per image: \$0\.0351 portrait or landscape/).waitFor();
  await page.getByLabel('Model', { exact: true }).selectOption('gpt-image-3');
  await page.getByText('No output estimate is available for this model and quality.').waitFor();
  await page.getByLabel('Model', { exact: true }).selectOption('gpt-image-2.6-flare');
  await page.getByLabel('Monthly request limit').fill('5');
  await page.getByRole('button', { name: 'Save connection' }).click();
  await page.getByText('3 of 5 requests this month (UTC)').waitFor();
  await page.getByText('Estimated cost this month: $0.07 · Cost unavailable for 1 of 3 requests').waitFor();
  await page.getByLabel('Display currency').selectOption('GBP');
  await page.getByText('Estimated cost this month: £0.06 · Cost unavailable for 1 of 3 requests').waitFor();
  await page.getByText('ECB reference rate from 4 Dec 2026').waitFor();
  await page.reload();
  await page.getByText('Estimated cost this month: £0.06 · Cost unavailable for 1 of 3 requests').waitFor();
  assert.equal(await page.getByLabel('Display currency').inputValue(), 'GBP');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByText(/Estimated output per image: £0\.0263 portrait or landscape/).waitFor();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(listAiConnections()[0].estimatedCostUsd, 0.074184, 'changing display currency preserves stored USD costs');
  assert.equal(catalogRequests.mock.calls.filter(call => call.arguments[0].includes('eurofxref-daily.xml')).length, 1);
  await page.getByRole('link', { name: 'Sources', exact: true }).click();
  await page.getByRole('button', { name: 'Add Source', exact: true }).click();
  await page.getByLabel('Provider Type').selectOption('ai_photo_remix');
  await page.getByLabel('Prompt 1', { exact: true }).waitFor();
  assert.match(await page.getByLabel('Prompt 1', { exact: true }).inputValue(), /hand-painted/);
  const movedPrompt = await page.getByLabel('Prompt 3', { exact: true }).inputValue();
  await page.getByRole('button', { name: 'Move prompt 3 up' }).focus();
  await page.keyboard.press('Enter');
  const moveUpAgain = page.getByRole('button', { name: 'Move prompt 2 up' });
  assert(await moveUpAgain.evaluate(button => document.activeElement === button));
  await page.keyboard.press('Enter');
  const firstPrompt = page.getByLabel('Prompt 1', { exact: true });
  assert.equal(await firstPrompt.inputValue(), movedPrompt);
  assert(await firstPrompt.evaluate(field => document.activeElement === field), 'focus follows the moved prompt to the top');
  await page.getByLabel('Source Name').fill('Remix from browser');
  await page.getByLabel('AI connection').selectOption(connection.id);
  await page.getByLabel('Reference image source').selectOption(base.id);
  await page.getByLabel('Prompt 1', { exact: true }).fill('Use a charcoal outline.');
  await page.getByRole('button', { name: 'Create Source', exact: true }).click();
  await page.getByRole('heading', { name: 'Remix from browser' }).waitFor();

  updateSource(base.id, { enabled: true });
  rejectImage = false;
  editPrompt = 'Use ink wash.';
  const nestedRemix = createSource({ name: 'Remix of a rotation', providerId: 'ai_photo_remix', category: 'image',
    config: { ...configForAi, imageSourceId: rotation.id, prompts: [{ text: editPrompt, enabled: true }] } });
  await resolve(nestedRemix, tomorrow, true);
  assert.equal(requests.mock.callCount(), 4, 'a remix can use the original photo selected by another rotation');
  assert.match((await resolve(nestedRemix, tomorrow)).imageDataUrl, /^data:image\/png;base64,/);

  editPrompt = 'Use charcoal and bold shapes.';
  const waitingRemix = createSource({ name: 'Delayed remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...configForAi, imageSourceId: reference.id, prompts: [{ text: editPrompt, enabled: true }] } });
  setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: waitingRemix.id }]);
  const waitForImage = Promise.withResolvers();
  const backendStarted = Promise.withResolvers();
  holdImage = waitForImage.promise;
  imageStarted = backendStarted.resolve;
  const scheduled = resolveImageSource(waitingRemix, portrait, new Date(), undefined, new AbortController().signal);
  try {
    await backendStarted.promise;
    await page.goto(new URL('/devices/' + device.id, page.url()).href);
    await page.getByRole('button', { name: 'Generate screen: Full Frame' }).click();
    await page.getByText('Generating image…', { exact: true }).waitFor();
    await page.waitForResponse(response => response.url().includes('/api/generate/jobs/'));
    const previous = page.getByRole('img', { name: 'Latest generated image for Full Frame' });
    const previousUrl = await previous.getAttribute('src');
    assert.equal(requests.mock.callCount(), 5, 'manual generation joins the in-flight scheduled remix');
    waitForImage.resolve();
    await page.getByText('Generated “Full Frame”.').waitFor();
    const previewUrl = await previous.getAttribute('src');
    assert.notEqual(previewUrl, previousUrl, 'the preview refreshes without another click');
    const response = await page.request.get(new URL(previewUrl, page.url()).href);
    const remixed = PNG.sync.read(await response.body());
    assert.deepEqual([...remixed.data.subarray(0, 3)], [0, 255, 0], 'manual generation publishes the remix and not the original');
    await page.getByRole('button', { name: 'Generate screen: Full Frame' }).click();
    await page.getByText('Generated “Full Frame”.').waitFor();
    assert.equal(requests.mock.callCount(), 5, 'generating again in the same period reuses the cached remix');
  } finally {
    waitForImage.resolve();
    await scheduled;
  }

  holdImage = undefined;
  editPrompt = 'Restyle the recovered photo.';
  saveAiConnection({ ...connectionConfig, monthlyLimit: 6 }, getAiConnection(connection.id));
  const flakyPhoto = createSource({ name: 'Flaky photo source', providerId: 'test_context', category: 'image',
    config: { imageDataUrl: 'data:image/png;base64,' + green.toString('base64') } });
  const retryRemix = createSource({ name: 'Retryable remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...configForAi, imageSourceId: flakyPhoto.id, prompts: [{ text: editPrompt, enabled: true }] } });
  const retry = () => resolveImageSource(retryRemix, portrait, today, 'Europe/London', new AbortController().signal, true);
  globalThis.inkstackFixturePhotoFails = true;
  try {
    await assert.rejects(retry(), /Could not prepare the image/);
    const row = getDb().prepare('SELECT attempted, error FROM ai_image_attempts WHERE source_id = ?').get(retryRemix.id);
    assert.equal(row.attempted, 0);
    assert(row.error);
    assert.equal(requests.mock.callCount(), 5, 'a failed photo read never contacts OpenAI');
  } finally {
    delete globalThis.inkstackFixturePhotoFails;
  }
  assert.match((await retry()).imageDataUrl, /^data:image\/png;base64,/);
  assert.equal(requests.mock.callCount(), 6, 'the same period can retry preparation after the photo is available');

  const eventConnection = saveAiConnection({ ...connectionConfig, name: 'Calendar cost fixture', monthlyLimit: 10 });
  const twoEvents = createSource({ name: 'Two birthdays', providerId: 'test_context', category: 'calendar',
    config: { calendar: true, secondDay: true } });
  const eventArtwork = createSource({ name: 'Shared event artwork', providerId: 'ai_artwork', category: 'image',
    config: { ...configForAi, connectionId: eventConnection.id } });
  const eventRotation = createSource({ name: 'Two-event rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [{ calendarSourceId: twoEvents.id, title: "Alex's birthday", imageSourceId: eventArtwork.id }] } });
  const dueAfterToday = [];
  const scheduledToday = await resolveImageSource(eventRotation, portrait, today, 'Europe/London',
    new AbortController().signal, false, prepare => dueAfterToday.push(prepare));
  const blueEvent = coloredPng(40, 60, [0, 0, 255]);
  const asDataUrl = png => 'data:image/png;base64,' + png.toString('base64');
  assert.equal(scheduledToday.imageDataUrl, asDataUrl(green));
  assert.equal(requests.mock.callCount(), 7, 'the current event is ready before tomorrow is prepared');
  assert.equal(dueAfterToday.length, 1);
  generatedPng = blueEvent;
  await dueAfterToday[0]();
  generatedPng = green;
  assert.equal((await resolve(eventRotation, tomorrow)).imageDataUrl, asDataUrl(blueEvent),
    'consecutive event days each have an image ready before the second day starts');
  for (const [day, png] of [[today, green], [tomorrow, blueEvent], [today, green], [tomorrow, blueEvent]]) {
    await resolve(eventRotation, day, true);
    assert.equal((await resolve(eventRotation, day)).imageDataUrl, asDataUrl(png));
  }
  assert.equal(requests.mock.callCount(), 8, 'interleaved events each use exactly one image request');
  assert.equal(listAiConnections().find(item => item.id === eventConnection.id).requestsThisMonth, 2);

  const abortRemix = createSource({ name: 'Interrupted remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...retryRemix.config, connectionId: eventConnection.id } });
  const aborted = new AbortController();
  const startedAbort = Promise.withResolvers();
  const releaseAbort = Promise.withResolvers();
  holdImage = releaseAbort.promise;
  imageStarted = startedAbort.resolve;
  const interrupted = resolveImageSource(abortRemix, portrait, today, 'Europe/London', aborted.signal, true);
  await startedAbort.promise;
  aborted.abort();
  releaseAbort.resolve();
  await assert.rejects(interrupted, { name: 'AbortError' });
  holdImage = undefined;
  await assert.rejects(resolveImageSource(abortRemix, portrait, today, 'Europe/London', new AbortController().signal, true),
    /request for this period was interrupted/);
  assert.equal(requests.mock.callCount(), 9, 'an interrupted paid request is never sent twice');
  assert.match(getDb().prepare('SELECT error FROM ai_image_attempts WHERE source_id = ? AND error IS NOT NULL').get(abortRemix.id).error, /interrupted/);

  const { generateDevice } = await import('../dist/generation/generateDevice.js');
  const { prepareManualScreenImages } = await import('../dist/ai/imageScheduler.js');
  const { getRunsByDeviceId } = await import('../dist/db/repos/runsRepo.js');
  const hub = createScreen({ name: 'Hub fallback', deviceId: device.id, templateId: 'hub', width: 480, height: 800,
    templateSettings: { imageEnabled: true, weatherMode: 'current', showTemp: true }, einkProcessingEnabled: false });
  // The initial connection has exhausted its limit and this artwork has no cached image.
  const limitedArtwork = createSource({ name: 'Limited artwork', providerId: 'ai_artwork', category: 'image', config: configForAi });
  setScreenSourceLinks(hub.id, [{ slotId: 'image', sourceId: limitedArtwork.id }, { slotId: 'weather', sourceId: weather.id }]);
  setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: limitedArtwork.id }]);
  const hubResult = await generateDevice(device.id, hub.id, { prepareAi: true });
  assert.equal(hubResult.success, true, hubResult.error);
  assert.match(getRunsByDeviceId(device.id).find(run => run.status === 'success').errorMessage, /monthly request limit/);
  assert.match((await generateDevice(device.id, screen.id, { prepareAi: true })).error, /monthly request limit/);
  const earlierFailures = await prepareManualScreenImages(screen, new Date());
  assert.equal(earlierFailures.length, 1);
  setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: base.id }]);
  assert.equal((await generateScreen(device, screen, new Date(), earlierFailures)).success, true,
    'reassignment ignores the old source preparation failure');

  saveAiConnection({ ...connectionConfig, name: 'Disposable connection' });
  await page.getByRole('link', { name: 'AI Generation' }).click();
  const openAiHeading = page.getByRole('heading', { name: 'OpenAI fixture' });
  await openAiHeading.waitFor();
  const openAiCard = openAiHeading.locator('../..');
  const delayedList = Promise.withResolvers();
  const releaseList = Promise.withResolvers();
  const oldListSettled = Promise.withResolvers();
  let delayNextList = true;
  await page.route('**/api/ai-generation/connections', async route => {
    if (route.request().method() !== 'GET' || !delayNextList) return route.continue();
    delayNextList = false;
    try {
      const response = await route.fetch();
      delayedList.resolve(route.request());
      await releaseList.promise;
      await route.fulfill({ response }).catch(() => {});
    } finally {
      oldListSettled.resolve();
    }
  });
  try {
    await openAiCard.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Monthly request limit').fill('20');
    await page.getByRole('button', { name: 'Save connection' }).click();
    const staleRequest = await delayedList.promise;
    const cancelledList = page.waitForEvent('requestfailed', request => request === staleRequest);
    await openAiCard.getByRole('button', { name: 'Edit', exact: true }).click();
    assert.equal(await page.getByLabel('Monthly request limit').inputValue(), '20');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    const disposableHeading = page.getByRole('heading', { name: 'Disposable connection' });
    await disposableHeading.locator('../..').getByRole('button', { name: 'Remove', exact: true }).click();
    const freshList = page.waitForResponse(response => response.url().endsWith('/api/ai-generation/connections') &&
      response.request().method() === 'GET');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await disposableHeading.waitFor({ state: 'detached' });
    assert((await cancelledList).failure(), 'deletion cancels the older browser request');
    const refreshed = await (await freshList).json();
    assert(!refreshed.some(connection => connection.name === 'Disposable connection'));
    releaseList.resolve();
    await oldListSettled.promise;
    assert.equal(await disposableHeading.count(), 0, 'an older list request cannot restore the removed card');
  } finally {
    releaseList.resolve();
  }


  const { claimImage, finishImage, fallbackImage, recentImageAttempt, recordPreparationError } =
    await import('../dist/ai/imageState.js');
  const regularKey = { rootId: art.id, sourceId: art.id, orientation: 'landscape', isEvent: 0 };
  const earlier = { ...regularKey, window: 'test-earlier', requestedAt: today.getTime() };
  const newer = { ...regularKey, window: 'test-newer', requestedAt: tomorrow.getTime() };
  assert(claimImage(newer, 0, eventConnection.id));
  assert(claimImage(earlier, 0, eventConnection.id));
  const firstImage = coloredPng(20, 10, [255, 0, 0]);
  finishImage(newer, green);
  finishImage(earlier, firstImage);
  assert.equal(claimImage(newer, 0, eventConnection.id), false);
  assert.deepEqual(fallbackImage(newer).png, green, 'late older results cannot replace the newest image');
  const otherOrientation = { ...newer, orientation: 'square', window: 'test-diagnostic' };
  recordPreparationError(otherOrientation, 'most recent diagnostic');
  getDb().prepare("UPDATE ai_image_attempts SET updated_at = '2026-12-07 12:00:00' WHERE source_id = ?").run(art.id);
  assert.equal(recentImageAttempt(art.id).error, 'most recent diagnostic', 'same-second writes retain their update order');

  // Migration 017 inserts a split ready row after the newer failed reservation.
  const legacySource = createSource({ name: 'Legacy ordering fixture', providerId: 'ai_artwork', category: 'image', config: configForAi });
  const migrated = { ...regularKey, sourceId: legacySource.id };
  const failedLegacy = { ...migrated, window: 'legacy-failed', requestedAt: today.getTime() };
  const readyLegacy = { ...migrated, window: 'legacy-ready', requestedAt: today.getTime() - 1 };
  const insertLegacy = getDb().prepare(`
    INSERT INTO ai_image_attempts (root_id, source_id, orientation, window, is_event, requested_at, attempted, ready, png, error)
    VALUES (@rootId, @sourceId, @orientation, @window, @isEvent, @requestedAt, 1, @ready, @png, @error)
  `);
  insertLegacy.run({ ...failedLegacy, ready: 0, png: null, error: 'failure imported from migration 017' });
  insertLegacy.run({ ...readyLegacy, ready: 1, png: green, error: null });
  getDb().prepare(`UPDATE ai_image_attempts SET update_order = 0, updated_at = '2026-12-06 12:00:00'
    WHERE window IN ('legacy-failed', 'legacy-ready')`).run();
  assert.equal(recentImageAttempt(legacySource.id).error, 'failure imported from migration 017',
    'the newer reservation outranks the older image when historical timestamps tie');
  recordPreparationError({ ...migrated, window: 'post-migration', requestedAt: tomorrow.getTime() }, 'new diagnostic');
  assert.equal(recentImageAttempt(legacySource.id).error, 'new diagnostic', 'new writes still outrank the backfill');


  const priorityConnection = saveAiConnection({ ...connectionConfig, name: 'Priority fixture', monthlyLimit: 1 });
  const artwork = (name, connectionId, message, extra = {}) => createSource({
    name, providerId: 'ai_artwork', category: 'image', config: {
      ...configForAi, connectionId, prompts: [{ text: message, enabled: true }], ...extra,
    },
  });
  const regularArt = artwork('Today first', priorityConnection.id, 'Draw today.');
  const upcomingArt = artwork('Tomorrow second', priorityConnection.id, 'Draw an event.');
  const priorityRotation = createSource({ name: 'Budget priority', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, choices: [{ sourceId: regularArt.id, weight: 100 }, { sourceId: base.id, weight: 0 }],
      events: [{ calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: upcomingArt.id }] } });
  const beforePriority = requests.mock.callCount();
  await resolve(priorityRotation, before, true);
  assert.equal(requests.mock.callCount(), beforePriority + 1);
  assert.equal(JSON.parse(requests.mock.calls[beforePriority].arguments[1].body).prompt, 'Draw today.');
  assert.match((await resolve(priorityRotation, before)).imageDataUrl, /^data:image\/png;base64,/);

  const heldWeather = createSource({ name: 'Slow weather', providerId: 'test_context', category: 'weather',
    config: { holdWeather: true } });
  const changedArt = artwork('Changing selection', eventConnection.id, 'Paint {{calendar.title}} in {{weather.condition}}.',
    { weatherSourceId: heldWeather.id });
  const choices = [{ sourceId: changedArt.id, weight: 100 }, { sourceId: base.id, weight: 0 }];
  const reconfigured = createSource({ name: 'Changing rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, choices, events: [] } });
  const weatherStarted = Promise.withResolvers();
  const releaseWeather = Promise.withResolvers();
  globalThis.inkstackFixtureHoldWeather = () => { weatherStarted.resolve(); return releaseWeather.promise; };
  try {
    const oldSelection = resolveImageSource(reconfigured, portrait, today, 'Europe/London', new AbortController().signal, true);
    await weatherStarted.promise;
    updateSource(reconfigured.id, { config: { ...reconfigured.config,
      choices: [{ sourceId: changedArt.id, weight: 0 }, { sourceId: base.id, weight: 100 }] } });
    releaseWeather.resolve();
    await assert.rejects(oldSelection, /source changed during preparation/);
    assert.equal(requests.mock.callCount(), beforePriority + 1, 'a superseded rotation never spends quota');
  } finally {
    releaseWeather.resolve();
    delete globalThis.inkstackFixtureHoldWeather;
  }

  const referenceWeather = createSource({ name: 'Slow remix weather', providerId: 'test_context', category: 'weather',
    config: { holdWeather: true } });
  const guardedRemix = createSource({ name: 'Reassigned reference remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...retryRemix.config, connectionId: eventConnection.id, weatherSourceId: referenceWeather.id,
      prompts: [{ text: 'Restyle the photo in {{weather.condition}}.', enabled: true }] } });
  const referenceRead = Promise.withResolvers();
  const releaseReference = Promise.withResolvers();
  globalThis.inkstackFixtureHoldWeather = () => { referenceRead.resolve(); return releaseReference.promise; };
  try {
    const prepared = resolveImageSource(guardedRemix, portrait, today, 'Europe/London', new AbortController().signal, true);
    await referenceRead.promise;
    updateSource(flakyPhoto.id, { enabled: false });
    releaseReference.resolve();
    await assert.rejects(prepared, /source changed during preparation/);
    assert.equal(requests.mock.callCount(), beforePriority + 1, 'disabling the already-read photo prevents its upload');
  } finally {
    releaseReference.resolve();
    delete globalThis.inkstackFixtureHoldWeather;
  }

  const agedCalendar = createSource({ name: 'Expiring calendar', providerId: 'test_context', category: 'calendar',
    config: { calendar: true } });
  const agedRotation = createSource({ name: 'Expiring calendar rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [{ calendarSourceId: agedCalendar.id, title: "Alex's birthday", imageSourceId: changedArt.id }] } });
  let cacheNow = Date.now();
  const cacheClock = t.mock.method(Date, 'now', () => cacheNow);
  try {
    await resolve(agedRotation, tomorrow, true); // Populate the cache without using the expired event.
    cacheNow += 24 * 60 * 60_000 - 1000;
    globalThis.inkstackFixtureCalendarFails = true;
    await resolve(agedRotation, tomorrow, true); // Failed refresh creates a cache hit spanning the expiry.
    cacheNow += 2000;
    await resolve(agedRotation, today, true);
    assert.equal(requests.mock.callCount(), beforePriority + 1, 'expired calendar data cannot spend quota');
  } finally {
    delete globalThis.inkstackFixtureCalendarFails;
    cacheClock.mock.restore();
  }

  const { getOpenAiPriceCatalog } = await import('../dist/ai/openaiPricing.js?offline-fixture');
  failCatalog = true;
  try {
    const pricing = await getOpenAiPriceCatalog();
    assert.equal(pricing.source, 'bundled');
    assert.deepEqual(pricing.rates.get('gpt-image-2.5-flare-2026-09-08'), pricing.rates.get('gpt-image-2.5-flare'));
    assert.equal(pricing.rates.has('gpt-image-3'), false);
  } finally {
    failCatalog = false;
  }

  const { startImageScheduler, stopImageScheduler, waitForImageScheduler } = await import('../dist/ai/imageScheduler.js');
  updateDevice(device.id, { enabled: false });
  const schedulerDevice = createDevice({ name: 'Scheduler concurrency fixture' });
  for (let index = 0; index < 5; index++) {
    const scheduledArt = artwork('Scheduled ' + index, eventConnection.id, 'Draw today.');
    const scheduledScreen = createScreen({ name: 'Scheduled ' + index, deviceId: schedulerDevice.id,
      templateId: 'full_frame', width: 40, height: 60 });
    setScreenSourceLinks(scheduledScreen.id, [{ slotId: 'image', sourceId: scheduledArt.id }]);
  }
  const fourStarted = Promise.withResolvers();
  const allowScheduled = Promise.withResolvers();
  let running = 0;
  holdImage = allowScheduled.promise;
  imageStarted = () => { if (++running === 4) fourStarted.resolve(); };
  const beforeScheduled = requests.mock.callCount();
  try {
    startImageScheduler();
    await fourStarted.promise;
    assert.equal(requests.mock.callCount() - beforeScheduled, 4, 'the worker starts four requests and queues the fifth');
    allowScheduled.resolve();
    await waitForImageScheduler();
    assert.equal(requests.mock.callCount() - beforeScheduled, 5);
  } finally {
    allowScheduled.resolve();
    stopImageScheduler();
    await waitForImageScheduler();
  }

});
