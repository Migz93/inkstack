import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, open, readFile, readdir, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setImmediate } from 'node:timers/promises';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

function coloredPng(width, height, color) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([...color, 255], i);
  return PNG.sync.write(png);
}

test('OpenAI rejects a header-only PNG before treating the response as an image', async t => {
  const { requestOpenAiImage } = await import('../dist/ai/openaiImages.js');
  const png = coloredPng(40, 60, [0, 255, 0]);
  let responseBytes = png.subarray(0, 33);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ b64_json: responseBytes.toString('base64') }] }));
  const options = { connection: { model: 'gpt-image-2.6-flare', quality: 'medium' }, apiKey: 'fixture-key',
    prompt: 'Draw today.', orientation: 'portrait', signal: new AbortController().signal };
  await assert.rejects(requestOpenAiImage(options), /did not return a supported PNG/);
  responseBytes = png;
  assert.deepEqual((await requestOpenAiImage(options)).png, png);
});

test('bare and dated OpenAI model IDs share their image quality options', async () => {
  const { qualitiesForImageModel } = await import('../dist/types/aiImages.js');
  assert.deepEqual(qualitiesForImageModel('gpt-image-2.6'), qualitiesForImageModel('gpt-image-2.6-2026-09-08'));
  assert(qualitiesForImageModel('gpt-image-2.6').includes('max'));
  assert(!qualitiesForImageModel('gpt-image-2.60').includes('max'));
});

test('image cost uses the reported image output tokens when OpenAI returns a breakdown', async () => {
  const { openAiImageCost } = await import('../dist/ai/openaiPricing.js');
  const rates = { textInput: 5, imageInput: 8, imageOutput: 30 };
  const usage = { input_tokens: 5, input_tokens_details: { text_tokens: 2, image_tokens: 3 }, output_tokens: 100 };
  assert.equal(openAiImageCost(rates, usage), 3034, 'older usage without a breakdown still prices the output total');
  assert.equal(openAiImageCost(rates, { ...usage, output_tokens_details: { image_tokens: 80, text_tokens: 20 } }), 2434);
  assert.equal(openAiImageCost(rates, { ...usage, output_tokens_details: { image_tokens: 80, text_tokens: 10 } }), undefined);
  assert.equal(openAiImageCost(rates, { ...usage, output_tokens_details: { image_tokens: 0, text_tokens: 100 } }), undefined);
});

test('local remix references tolerate short reads and reject files truncated during reading', async t => {
  const { prepareReference } = await import('../dist/ai/openaiImages.js');
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-reference-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const imageLocalPath = path.join(directory, 'photo.png');
  const png = coloredPng(40, 60, [0, 255, 0]);
  await writeFile(imageLocalPath, png);
  const probe = await open(imageLocalPath);
  const prototype = Object.getPrototypeOf(probe);
  await probe.close();
  const read = prototype.read;
  let truncateOnRead = false;
  const shortReads = t.mock.method(prototype, 'read', async function (buffer, offset, length, position) {
    const result = await read.call(this, buffer, offset, Math.min(16, length), position);
    if (truncateOnRead && position === 0) await truncate(imageLocalPath, result.bytesRead);
    return result;
  });
  const reference = await prepareReference({ imageLocalPath });
  assert.deepEqual(Buffer.from(await reference.arrayBuffer()), png);
  assert(shortReads.mock.callCount() > 1);
  truncateOnRead = true;
  await assert.rejects(prepareReference({ imageLocalPath }), /Reference image changed while being read/);
  await truncate(imageLocalPath, 0);
  await assert.rejects(prepareReference({ imageLocalPath }), /reference image is empty or unavailable/);
  await truncate(imageLocalPath, 32 * 1024 * 1024 + 1);
  await assert.rejects(prepareReference({ imageLocalPath }), /exceeds the supported size/);
});

test('AI rotation, edits, context, limits and Full Frame work together without contacting OpenAI', { timeout: 45_000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'inkstack-ai-'));
  let browser;
  let server;
  let closeDatabase;
  let shutdownPlaywright;
  const intervals = [];
  t.after(async () => {
    const errors = [];
    const cleanups = [
      () => browser?.close(),
      () => server && new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
      () => intervals.forEach(clearInterval),
      () => shutdownPlaywright?.(),
      () => closeDatabase?.(),
      () => rm(root, { recursive: true, force: true }),
    ];
    for (const cleanup of cleanups) {
      try { await cleanup(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Could not clean up the image test fixture');
  });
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

  const { initializeDatabase, runMigrations, getDb, closeDatabase: closeDb } = await import('../dist/db/db.js');
  const { discoverPlugins } = await import('../dist/plugins/discover.js');
  const { registerProviderPlugin, registerTemplatePlugin } = await import('../dist/plugins/registry.js');
  const { createSource, getSourceById, updateSource } = await import('../dist/db/repos/sourcesRepo.js');
  const { createDevice, getEnabledDevices, updateDevice } = await import('../dist/db/repos/devicesRepo.js');
  const { createScreen, setScreenSourceLinks } = await import('../dist/db/repos/screensRepo.js');
  const { getAiConnection, listAiConnections, saveAiConnection } = await import('../dist/ai/connections.js');
  const { validateImageSource } = await import('../dist/ai/sourceValidation.js');
  const { resolveImageSource, resolvePreparedImage, photoSelection } = await import('../dist/ai/imageSources.js');
  const { generateScreen } = await import('../dist/generation/generateScreen.js');
  const { renderScreen, shutdownPlaywright: stopRenderer } = await import('../dist/render/playwright.js');
  const { ensureDirectories } = await import('../dist/storage/paths.js');
  await ensureDirectories();
  initializeDatabase();
  closeDatabase = closeDb;
  shutdownPlaywright = stopRenderer;
  runMigrations();
  await discoverPlugins();

  const fixtureDay = '2026-12-06';
  const before = new Date('2026-12-05T12:00:00Z');
  const today = new Date(fixtureDay + 'T12:00:00Z');
  const tomorrow = new Date('2026-12-07T12:00:00Z');
  const fixture = path.join(root, 'test_context');
  await mkdir(fixture);
  await writeFile(path.join(fixture, 'test_context.js'), `
    export async function fetchData(config, _name, _id, signal) {
      if (config.imageDataUrl) {
        if (config.trackReads) globalThis.inkstackFixturePhotoRead?.();
        if (globalThis.inkstackFixturePhotoFails) throw new Error('Fixture photo share unavailable');
        return { imageDataUrl: config.imageDataUrl };
      }
      if (config.holdWeather) await globalThis.inkstackFixtureHoldWeather?.();
      if (config.holdCalendar) await globalThis.inkstackFixtureHoldCalendar(signal);
      if (config.calendar && globalThis.inkstackFixtureCalendarFails) throw new Error('Fixture feed unavailable');
      return config.calendar ? [{ title: "Alex's birthday", start: "${fixtureDay}",
        end: "2026-12-07", allDay: true, uid: "birthday" },
        ...(config.secondDay ? [{ title: "Alex's birthday", start: "2026-12-07", end: "2026-12-08",
          allDay: true, uid: "second-birthday" }] : [])] :
        { status: "Fog", temperature: 8, temperatureUnit: "°C" };
    }
    export async function selectPhotos(config, _name, _id, selection) {
      if (config.matchPhoto && selection.mode === 'match_screen') return { imageDataUrl: config.matchPhoto };
      return fetchData(config);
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
  let excludeSavedModel = false;
  let holdCatalog;
  let brokenStream = false;
  let rejectCredential = false;
  const referencesSent = [];
  let holdImage;
  let imageStarted;
  let imageFinished;
  let editPrompt = "Paint Alex's birthday in Fog.";
  const requests = t.mock.fn(async (url, options) => {
    assert(['Bearer synthetic-ai-key', 'Bearer corrected-fixture-key'].includes(options.headers.Authorization));
    if (rejectCredential) return new Response('', { status: 401 });
    if (url.endsWith('/edits')) {
      const form = options.body;
      assert.equal(form.get('size'), '1024x1536');
      assert.equal(form.get('quality'), 'medium');
      assert.equal(form.get('prompt'), editPrompt);
      assert.equal(form.get('image[]').type, 'image/png');
      referencesSent.push(Buffer.from(await form.get('image[]').arrayBuffer()));
    } else {
      assert.equal(url, 'https://api.openai.com/v1/images/generations');
      const body = JSON.parse(options.body);
      assert.equal(body.n, 1);
      assert([rejectImage ? 'Paint unavailable in Fog.' : "Paint Alex's birthday in Fog.", 'Draw today.', 'Draw an event.',
        'Draw in unavailable.', 'Draw today. Fog'].includes(body.prompt), body.prompt);
    }
    if (holdImage) {
      const finished = imageFinished;
      imageStarted?.();
      try {
        await holdImage;
      } finally {
        finished?.();
      }
    }
    options.signal.throwIfAborted();
    if (brokenStream) return new Response(new ReadableStream({
      pull(controller) { controller.error(new Error('broken fixture response body')); },
    }));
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
        .filter(id => !excludeSavedModel || id !== 'gpt-image-2.6-flare').map(id => ({ id })) });
    }
    if (url === 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json') {
      assert.equal(options.headers, undefined, 'the public price catalog receives no credential');
      await holdCatalog?.();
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
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  browser = await chromium.launch();
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:' + server.address().port });
  page.setDefaultTimeout(10_000);
  await page.goto('/');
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
  const csrf = await page.request.get('/auth/csrf-token');
  assert(csrf.ok());
  const { token } = await csrf.json();
  const missingDevice = '/api/generate/device/no-such-device';
  const preferenceRequest = prefer => page.request.post(missingDevice, {
    headers: { Prefer: prefer, 'X-CSRF-Token': token }, data: {},
  });
  const quotedOnly = await preferenceRequest('example="a\\",respond-async,b"');
  assert.equal(quotedOnly.status(), 400);
  assert.match((await quotedOnly.json()).error, /device not found/i);
  assert.equal((await preferenceRequest('example="incomplete, respond-async')).status(), 400);
  const requestedAsync = await preferenceRequest('example="a,respond-async,b", Respond-Async; detail="a,b"');
  assert.equal(requestedAsync.status(), 202);
  assert.equal(requestedAsync.headers()['preference-applied'], 'respond-async');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.getByLabel('Project API key').inputValue(), '');
  await page.getByRole('option', { name: 'gpt-image-3', exact: true }).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('option', { name: 'gpt-6', exact: true }).count(), 0);
  await page.getByText(/Estimated output per image: \$0\.0351 portrait or landscape/).waitFor();
  await page.getByLabel('Model', { exact: true }).selectOption('gpt-image-2.6-sunburst');
  await page.getByText(/Using bundled rates/).waitFor();
  await page.getByLabel('Model', { exact: true }).selectOption('gpt-image-2.6-flare');
  excludeSavedModel = true;
  await page.getByRole('button', { name: 'Refresh models from OpenAI' }).click();
  await page.getByText(/You can still edit the connection name/).waitFor();
  await page.getByLabel('Quality', { exact: true }).selectOption('low');
  await page.getByText('Choose a model available for this key before saving.').waitFor();
  assert(await page.getByRole('button', { name: 'Save connection' }).isDisabled());
  await page.getByLabel('Quality', { exact: true }).selectOption('medium');
  const versionBeforePause = getAiConnection(connection.id).credential_revision;
  await page.getByLabel('Monthly request limit').fill('0');
  await page.getByRole('button', { name: 'Save connection' }).click();
  await page.getByText('3 of 0 requests this month (UTC)').waitFor();
  assert.equal(getAiConnection(connection.id).credential_revision, versionBeforePause);
  assert.equal(getAiConnection(connection.id).model, connection.model);
  excludeSavedModel = false;
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('option', { name: 'gpt-image-3', exact: true }).waitFor({ state: 'attached' });
  await page.getByLabel('Model', { exact: true }).selectOption('gpt-image-3');
  await page.getByText('No output estimate is available for this model and quality.').waitFor();
  await page.getByLabel('Model', { exact: true }).selectOption('gpt-image-2.6-flare');
  await page.getByLabel('Monthly request limit').fill('5');
  const retentionField = page.getByLabel('Keep generated images (days)');
  assert.equal(await retentionField.inputValue(), '0');
  await retentionField.fill('7');
  await page.getByRole('button', { name: 'Save connection' }).click();
  await page.getByText('3 of 5 requests this month (UTC)').waitFor();
  await page.getByText('Generated images kept for 7 days').waitFor();
  await page.getByText('Estimated cost this month: $0.07 · Cost unavailable for 1 of 3 requests').waitFor();
  await page.getByLabel('Display currency').selectOption('GBP');
  await page.getByText('Estimated cost this month: £0.06 · Cost unavailable for 1 of 3 requests').waitFor();
  await page.getByText('ECB reference rate from 4 Dec 2026').waitFor();
  await page.reload();
  await page.getByText('Estimated cost this month: £0.06 · Cost unavailable for 1 of 3 requests').waitFor();
  await page.getByText('Generated images kept for 7 days').waitFor();
  assert.equal(await page.getByLabel('Display currency').inputValue(), 'GBP');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByText(/Estimated output per image: £0\.0263 portrait or landscape/).waitFor();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(listAiConnections()[0].estimatedCostUsd, 0.074184, 'changing display currency preserves stored USD costs');
  assert.equal(catalogRequests.mock.calls.filter(call => call.arguments[0].includes('eurofxref-daily.xml')).length, 1);
  await page.getByRole('link', { name: 'Sources', exact: true }).click();
  const connectionsUrl = '**/api/ai-generation/connections';
  let connectionLoads = 0;
  const connectionRoute = route => {
    connectionLoads++;
    return connectionLoads === 1
      ? route.fulfill({ status: 503, json: { error: 'Fixture connection list unavailable' } })
      : route.fulfill({ json: [] });
  };
  await page.route(connectionsUrl, connectionRoute);
  await page.getByRole('button', { name: 'Add Source', exact: true }).click();
  await page.getByLabel('Provider Type').selectOption('ai_photo_remix');
  await page.getByText('Fixture connection list unavailable').waitFor();
  await page.getByLabel('Source Name').fill('Remix from browser');
  await page.getByRole('button', { name: 'Retry loading connections' }).click();
  const addConnection = page.getByRole('link', { name: /Add an AI connection/ });
  const [connectionTab] = await Promise.all([page.waitForEvent('popup'), addConnection.click()]);
  await page.unroute(connectionsUrl, connectionRoute);
  await connectionTab.getByRole('heading', { name: 'AI Generation', exact: true }).waitFor();
  await connectionTab.close();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('option', { name: 'OpenAI fixture', exact: true }).waitFor({ state: 'attached' });
  assert.equal(await page.getByLabel('Source Name').inputValue(), 'Remix from browser');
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
    await Promise.race([backendStarted.promise, scheduled.then(() => assert.fail('Scheduled remix finished before the provider started'))]);
    await page.goto(new URL('/devices/' + device.id, page.url()).href);
    await Promise.all([
      page.waitForResponse(response => response.url().includes('/api/generate/jobs/')),
      page.getByRole('button', { name: 'Generate screen: Full Frame' }).click(),
    ]);
    await page.getByText('Generating image…', { exact: true }).waitFor();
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
    config: { imageDataUrl: 'data:image/png;base64,' + green.toString('base64'), trackReads: true } });
  const retryRemix = createSource({ name: 'Retryable remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...configForAi, imageSourceId: flakyPhoto.id, prompts: [{ text: editPrompt, enabled: true }] } });
  const retry = manual => resolveImageSource(retryRemix, portrait, today, 'Europe/London', new AbortController().signal, manual);
  let photoReads = 0;
  globalThis.inkstackFixturePhotoRead = () => { photoReads++; };
  globalThis.inkstackFixturePhotoFails = true;
  try {
    assert.equal(await retry(false), undefined);
    const db = getDb();
    const row = db.prepare('SELECT attempted, error FROM ai_image_attempts WHERE source_id = ?').get(retryRemix.id);
    assert.equal(row.attempted, 0);
    assert(row.error);
    assert.equal(photoReads, 1);
    assert.equal(await retry(false), undefined);
    assert.equal(photoReads, 1, 'a recent failure delays the scheduled retry');
    db.prepare("UPDATE ai_image_attempts SET rejected_credential = 'old-key-revision' WHERE source_id = ?").run(retryRemix.id);
    assert.equal(await retry(false), undefined);
    assert.equal(photoReads, 2, 'a replaced key can retry a rejected attempt');
    assert.equal(await retry(false), undefined);
    assert.equal(photoReads, 2, 'a photo read failure with the new key delays the next scheduled retry');
    assert.equal(requests.mock.callCount(), 5, 'a failed photo read never contacts OpenAI');
    delete globalThis.inkstackFixturePhotoFails;
    assert.match((await retry(true)).imageDataUrl, /^data:image\/png;base64,/);
    assert.equal(photoReads, 3, 'manual preparation retries immediately');
  } finally {
    delete globalThis.inkstackFixturePhotoFails;
    delete globalThis.inkstackFixturePhotoRead;
  }
  assert.equal(requests.mock.callCount(), 6, 'the same period can retry preparation after the photo is available');

  const eventConnection = saveAiConnection({ ...connectionConfig, name: 'Calendar cost fixture', monthlyLimit: 10 });
  const twoEvents = createSource({ name: 'Two birthdays', providerId: 'test_context', category: 'calendar',
    config: { calendar: true, secondDay: true } });
  const eventArtwork = createSource({ name: 'Shared event artwork', providerId: 'ai_artwork', category: 'image',
    config: { ...configForAi, connectionId: eventConnection.id } });
  const eventRotation = createSource({ name: 'Two-event rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [{ calendarSourceId: twoEvents.id, title: "Alex's birthday", imageSourceId: eventArtwork.id }] } });
  const pendingOverride = await resolvePreparedImage(eventRotation, portrait, today, 'Europe/London');
  assert(pendingOverride?.photos?.length, 'prepared reads can fall back to the weighted original while an override is empty');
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
  const { resolveImageSource: coldResolve } = await import('../dist/ai/imageSources.js?cold-render-fixture');
  const coldImage = await coldResolve(eventRotation, portrait, tomorrow, 'Europe/London');
  assert.equal(coldImage.imageDataUrl, asDataUrl(blueEvent), 'a cold render finds the saved event image without dispatch');
  assert.equal(requests.mock.callCount(), 8);
  assert.equal(listAiConnections().find(item => item.id === eventConnection.id).requestsThisMonth, 2);
  const quietRead = await resolveImageSource(eventRotation, portrait, today, 'Europe/London',
    new AbortController().signal, false, undefined, undefined, { readinessOnly: true });
  assert.equal(quietRead, undefined, 'scheduler checks do not return cached image bytes');
  assert.equal(requests.mock.callCount(), 8, 'scheduler checks recognize ready current and upcoming events');

  const parentRotation = createSource({ name: 'Parent rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, choices: [{ sourceId: eventRotation.id, weight: 1 }, { sourceId: base.id, weight: 0 }],
      events: [{ calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: base.id }] } });
  const parentPreparations = [];
  await resolveImageSource(parentRotation, portrait, before, 'Europe/London',
    new AbortController().signal, false, prepare => parentPreparations.push(prepare));
  assert.equal(parentPreparations.length, 1, 'only the assigned rotation can prepare a future override');
  await parentPreparations[0]();
  assert.equal(requests.mock.callCount(), 8, 'the nested artwork does not spend quota before the parent’s override');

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

  const { generateDevice, withDeviceQueue } = await import('../dist/generation/generateDevice.js');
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
  const pausedConnection = saveAiConnection({ ...connectionConfig, name: 'Paused override fixture', monthlyLimit: 0 });
  const readMonth = t.mock.method(Date.prototype, 'toISOString', () => '2026-12-01T00:00:00.000Z');
  try {
    assert(listAiConnections().length > 1);
    assert.equal(readMonth.mock.callCount(), 1, 'a connection list uses one UTC month snapshot');
  } finally {
    readMonth.mock.restore();
  }
  const pausedRemix = createSource({ name: 'Paused calendar remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...remix.config, connectionId: pausedConnection.id } });
  const pausedRotation = createSource({ name: 'Rotation with failed override', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [{ calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: pausedRemix.id }] } });
  setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: pausedRotation.id }]);
  const published = await readFile(framed.outputPath);
  const pausedFailures = await prepareManualScreenImages(screen, today);
  assert.equal(pausedFailures.length, 1);
  const failedOverride = await generateScreen(device, screen, today, pausedFailures, true);
  assert.equal(failedOverride.success, false);
  assert.match(failedOverride.error, /monthly request limit/);
  assert.deepEqual(await readFile(framed.outputPath), published, 'manual override failure preserves the published image');
  const reoriented = await generateScreen(device, { ...screen, width: 60, height: 40 }, today, pausedFailures, true);
  assert.equal(reoriented.success, true, 'a portrait failure does not block the landscape selection');
  assert.deepEqual(reoriented.warnings, []);
  assert.equal((await generateScreen(device, screen, today)).success, true, 'scheduled rendering can still use its fallback');
  setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: limitedArtwork.id }]);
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


  let failRefresh = true;
  await page.route('**/api/ai-generation/connections', async route => {
    if (route.request().method() === 'GET' && failRefresh) {
      failRefresh = false;
      return route.fulfill({ status: 503, json: { error: 'Fixture connection refresh failed' } });
    }
    return route.fallback();
  });
  await openAiCard.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Save connection' }).click();
  const refreshError = page.getByRole('alert').filter({ hasText: 'Fixture connection refresh failed' });
  await refreshError.waitFor();
  await openAiCard.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Save connection' }).click();
  await refreshError.waitFor({ state: 'detached' });

  const { claimImage, finishImage, fallbackImage, hasActiveImageRequest, previousPromptIndex, pruneImageAttempts, recentImageAttempt, recordPreparationError } =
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
  const oldDiagnostic = { ...earlier, orientation: 'square', window: 'test-old-diagnostic' };
  const otherOrientation = { ...newer, orientation: 'square', window: 'test-new-diagnostic' };
  recordPreparationError(oldDiagnostic, 'old diagnostic');
  recordPreparationError(otherOrientation, 'newer request');
  recordPreparationError(oldDiagnostic, 'most recent diagnostic');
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
    const bundledRate = pricing.rates.get('gpt-image-2.5-flare');
    assert(bundledRate, 'the offline catalogue contains the model’s price');
    assert.deepEqual(pricing.rates.get('gpt-image-2.5-flare-2026-09-08'), bundledRate);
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
  const fourStarted = new EventTarget();
  const allowScheduled = Promise.withResolvers();
  let running = 0;
  let peakRunning = 0;
  holdImage = allowScheduled.promise;
  imageStarted = () => {
    running++;
    peakRunning = Math.max(peakRunning, running);
    if (running === 4) fourStarted.dispatchEvent(new Event('ready'));
  };
  imageFinished = () => { running--; };
  const beforeScheduled = requests.mock.callCount();
  const pruneFixture = { ...regularKey, window: 'fixture-stale-preparation', requestedAt: 0 };
  recordPreparationError(pruneFixture, 'Old preparation failure');
  getDb().exec(`
    UPDATE ai_image_attempts SET updated_at = '2000-01-01 00:00:00' WHERE window = 'fixture-stale-preparation';
    CREATE TEMP TRIGGER fixture_prune_failure BEFORE DELETE ON ai_image_attempts
      WHEN OLD.window = 'fixture-stale-preparation' BEGIN SELECT RAISE(ABORT, 'fixture prune failure'); END;
  `);
  try {
    const ready = once(fourStarted, 'ready', { signal: AbortSignal.timeout(5_000) });
    startImageScheduler();
    await ready;
    await setImmediate();
    assert.equal(running, 4, 'the fifth request stays queued while the first four are held');
    assert.equal(requests.mock.callCount() - beforeScheduled, 4);
    allowScheduled.resolve();
    await waitForImageScheduler();
    assert.equal(requests.mock.callCount() - beforeScheduled, 5);
    assert.equal(running, 0);
    assert.equal(peakRunning, 4, 'no more than four provider requests overlap');
  } finally {
    getDb().exec('DROP TRIGGER fixture_prune_failure');
    allowScheduled.resolve();
    stopImageScheduler();
    await waitForImageScheduler();
    holdImage = undefined;
    imageStarted = undefined;
    imageFinished = undefined;
  }


  const providerConnection = saveAiConnection({ ...connectionConfig, name: 'Provider edge cases', monthlyLimit: 10 });
  const assignmentDevice = createDevice({ name: 'Assignment query failure fixture' });
  const assignmentConnection = saveAiConnection({ ...connectionConfig, name: 'Assignment query fixture' });
  for (let index = 0; index < 2; index++) {
    const art = artwork('Assignment artwork ' + index, assignmentConnection.id, 'Draw today.');
    const screen = createScreen({ name: 'Assignment screen ' + index, deviceId: assignmentDevice.id,
      templateId: 'full_frame', width: 40, height: 60 });
    setScreenSourceLinks(screen.id, [{ slotId: 'image', sourceId: art.id }]);
  }
  updateDevice(schedulerDevice.id, { enabled: false });
  const reader = getDb();
  const prepare = reader.prepare.bind(reader);
  let failAssignment = true;
  const assignmentQuery = t.mock.method(reader, 'prepare', sql => {
    if (failAssignment && sql.includes('screen_source_links AS links')) {
      failAssignment = false;
      throw new Error('Fixture assignment read failed');
    }
    return prepare(sql);
  });
  const providerStarted = Promise.withResolvers();
  const releaseProvider = Promise.withResolvers();
  holdImage = releaseProvider.promise;
  imageStarted = providerStarted.resolve;
  try {
    startImageScheduler();
    let settled = false;
    const poll = waitForImageScheduler().then(() => { settled = true; });
    await providerStarted.promise;
    assert.equal(failAssignment, false, 'the assignment query failed in one worker');
    await setImmediate();
    assert.equal(settled, false, 'the poll stays active until surviving workers finish');
    releaseProvider.resolve();
    await poll;
  } finally {
    releaseProvider.resolve();
    stopImageScheduler();
    await waitForImageScheduler();
    assignmentQuery.mock.restore();
    holdImage = undefined;
    imageStarted = undefined;
    updateDevice(assignmentDevice.id, { enabled: false });
    updateDevice(schedulerDevice.id, { enabled: true });
  }
  const handoff = { ...retryRemix.config, connectionId: providerConnection.id, prompts: [{ text: 'Restyle the fixture.', enabled: true }] };
  editPrompt = handoff.prompts[0].text;
  const blueReference = createSource({ name: 'Blue reference', providerId: 'test_context', category: 'image',
    config: { imageDataUrl: asDataUrl(blueEvent) } });
  const greenReference = createSource({ name: 'Green reference', providerId: 'test_context', category: 'image',
    config: { imageDataUrl: asDataUrl(green) } });
  const datedReferenceId = 'upcoming-reference-rotation';
  const datedReferenceConfig = { cadence: rotation.config.cadence, choices: [
    { sourceId: blueReference.id, weight: 1 }, { sourceId: greenReference.id, weight: 1 },
  ], events: [] };
  getDb().prepare(`INSERT INTO sources (id, name, category, provider_id, config_json)
    VALUES (?, 'Dated reference', 'image', 'image_rotation', ?)`).run(datedReferenceId, JSON.stringify(datedReferenceConfig));
  const datedRemix = createSource({ name: 'Dated remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...handoff, imageSourceId: datedReferenceId } });
  const prewarmedRotation = createSource({ name: 'Upcoming reference', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [{ ...rotation.config.events[0], imageSourceId: datedRemix.id }] } });
  const uploadsBeforeEvent = referencesSent.length;
  await resolve(prewarmedRotation, before, true);
  assert.equal(referencesSent.length, uploadsBeforeEvent + 1);
  assert.deepEqual(referencesSent.at(-1), blueEvent, 'prewarming uses the upcoming day’s winning reference');

  const emptyReference = createSource({ name: 'Empty photo folder', providerId: 'test_context', category: 'image', config: {} });
  const emptyOverride = createSource({ name: 'Empty calendar photo folder', providerId: 'test_context', category: 'image', config: {} });
  updateSource(datedReferenceId, { config: { ...datedReferenceConfig, choices: [
    { sourceId: emptyReference.id, weight: 1 }, { sourceId: greenReference.id, weight: 1 },
  ], events: [{ calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: emptyOverride.id }] } });
  const fallbackRemix = createSource({ name: 'Fallback reference', providerId: 'ai_photo_remix', category: 'image',
    config: { ...handoff, imageSourceId: datedReferenceId } });
  const uploadsBeforeFallback = referencesSent.length;
  assert.match((await resolveImageSource(fallbackRemix, portrait, today, 'Europe/London',
    new AbortController().signal, true)).imageDataUrl, /^data:image\/png;base64,/);
  assert.equal(referencesSent.length, uploadsBeforeFallback + 1);
  assert.deepEqual(referencesSent.at(-1), green, 'an empty calendar override lets the remix read a usable rotation choice');

  const credentialArt = artwork('Credential retry', providerConnection.id, 'Draw today.');
  const originalOpenAiKey = getAiConnection(providerConnection.id).api_key;
  getDb().prepare("UPDATE ai_connections SET api_key = '{}' WHERE id = ?").run(providerConnection.id);
  const beforeCredentialRetry = requests.mock.callCount();
  try {
    await resolve(credentialArt, today, true);
    assert.match(recentImageAttempt(credentialArt.id).error, /saved key/);
    assert.equal(requests.mock.callCount(), beforeCredentialRetry);
  } finally {
    getDb().prepare('UPDATE ai_connections SET api_key = ? WHERE id = ?').run(originalOpenAiKey, providerConnection.id);
  }
  await resolve(credentialArt, today, true);
  assert.equal(requests.mock.callCount(), beforeCredentialRetry + 1, 'repairing a key retries the same window');

  const streamArt = artwork('Stream failure', providerConnection.id, 'Draw today.');
  brokenStream = true;
  try {
    await resolve(streamArt, today, true);
    assert.match(recentImageAttempt(streamArt.id).error, /response stream was interrupted/);
  } finally {
    brokenStream = false;
  }

  const heldPhoto = createSource({ name: 'Blocked photo', providerId: 'test_context', category: 'image',
    config: { holdWeather: true } });
  const holdRead = Promise.withResolvers();
  const readEntered = Promise.withResolvers();
  globalThis.inkstackFixtureHoldWeather = () => { readEntered.resolve(); return holdRead.promise; };
  const providerAbort = new AbortController();
  try {
    const pendingPhoto = resolveImageSource(heldPhoto, portrait, today, 'Europe/London', providerAbort.signal, true);
    await readEntered.promise;
    providerAbort.abort();
    await assert.rejects(pendingPhoto, { name: 'AbortError' });
  } finally {
    holdRead.resolve();
    delete globalThis.inkstackFixtureHoldWeather;
  }

  updateDevice(schedulerDevice.id, { enabled: false });
  const layoutDevice = createDevice({ name: 'Layout fixture' });
  const adaptablePhoto = createSource({ name: 'Match or smart photo', providerId: 'test_context', category: 'image',
    config: { imageDataUrl: asDataUrl(green), matchPhoto: asDataUrl(blueEvent) } });
  const layoutRemix = createSource({ name: 'Layout remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...handoff, imageSourceId: adaptablePhoto.id } });
  for (const photoLayout of ['smart', 'match_screen']) {
    const layoutScreen = createScreen({ name: photoLayout, deviceId: layoutDevice.id, templateId: 'full_frame',
      width: 40, height: 60, templateSettings: { photoLayout } });
    setScreenSourceLinks(layoutScreen.id, [{ slotId: 'image', sourceId: layoutRemix.id }]);
  }
  holdImage = undefined;
  const uploadsBeforeLayouts = referencesSent.length;
  try {
    startImageScheduler();
    await waitForImageScheduler();
    assert.deepEqual(new Set(referencesSent.slice(uploadsBeforeLayouts).map(asDataUrl)),
      new Set([asDataUrl(green), asDataUrl(blueEvent)]), 'screens with different layouts prepare different reference variants');
  } finally {
    stopImageScheduler();
    await waitForImageScheduler();
  }


  const retriedConnection = saveAiConnection({ ...connectionConfig, name: 'Rejected key fixture', monthlyLimit: 1 });
  const retriedArt = artwork('Rejected provider key', retriedConnection.id, 'Draw today.',
    { cadence: { interval: 30, unit: 'day' } });
  const prepareRetriedArt = () => resolveImageSource(retriedArt, portrait, today, 'Europe/London',
    new AbortController().signal, true);
  const beforeRejection = requests.mock.callCount();
  const { aiConnectionInput } = await import('../dist/ai/config.js');
  const { sealAiApiKey } = await import('../dist/storage/sourceSecrets.js');
  const invalidKey = 'synthetic\nfixture-key';
  assert.equal(aiConnectionInput.safeParse({ ...connectionConfig, apiKey: invalidKey }).success, false);
  const storedKey = JSON.stringify(sealAiApiKey(retriedConnection.id, invalidKey));
  getDb().prepare('UPDATE ai_connections SET api_key = ? WHERE id = ?').run(storedKey, retriedConnection.id);
  await assert.rejects(prepareRetriedArt(), /saved key/);
  assert.equal(requests.mock.callCount(), beforeRejection, 'an invalid saved key never sends traffic');
  assert.equal(listAiConnections().find(item => item.id === retriedConnection.id).requestsThisMonth, 0);
  saveAiConnection({ ...connectionConfig, name: retriedConnection.name, monthlyLimit: 1 }, getAiConnection(retriedConnection.id));
  rejectCredential = true;
  try {
    await assert.rejects(prepareRetriedArt(), /OpenAI rejected the saved key/);
    const rejectedRevision = getAiConnection(retriedConnection.id).credential_revision;
    const rejectedAttempt = getDb().prepare('SELECT window, requested_at FROM ai_image_attempts WHERE source_id = ?').get(retriedArt.id);
    recordPreparationError({ rootId: retriedArt.id, sourceId: retriedArt.id, orientation: 'portrait',
      window: rejectedAttempt.window, requestedAt: rejectedAttempt.requested_at, isEvent: 0 }, 'A parallel photo read failed', rejectedRevision);
    assert.match(recentImageAttempt(retriedArt.id).error, /OpenAI rejected the saved key/);
    getDb().prepare("UPDATE ai_image_attempts SET updated_at = datetime('now', '-8 days') WHERE source_id = ?").run(retriedArt.id);
    pruneImageAttempts();
    await assert.rejects(prepareRetriedArt(), /OpenAI rejected the saved key/);
    assert.equal(requests.mock.callCount(), beforeRejection + 1, 'a long cadence keeps its active rejection after cache pruning');
    saveAiConnection({ ...connectionConfig, name: 'Renamed rejected key fixture', apiKey: undefined, monthlyLimit: 1 },
      getAiConnection(retriedConnection.id));
    assert.equal(getAiConnection(retriedConnection.id).credential_revision, rejectedRevision);
    await assert.rejects(prepareRetriedArt(), /OpenAI rejected the saved key/);
    assert.equal(requests.mock.callCount(), beforeRejection + 1, 'editing the name without replacing the key preserves the rejection');
    assert.equal(listAiConnections().find(item => item.id === retriedConnection.id).requestsThisMonth, 0);
  } finally {
    rejectCredential = false;
  }
  saveAiConnection({ ...connectionConfig, name: retriedConnection.name, apiKey: 'corrected-fixture-key', monthlyLimit: 1 },
    getAiConnection(retriedConnection.id));
  assert.match((await prepareRetriedArt()).imageDataUrl, /^data:image\/png;base64,/);
  assert.equal(requests.mock.callCount(), beforeRejection + 2, 'a corrected key can retry despite the one-request limit');

  const layoutHistory = { rootId: layoutRemix.id, sourceId: layoutRemix.id, orientation: 'square', isEvent: 0 };
  assert(claimImage({ ...layoutHistory, window: 'fixture-smart', requestedAt: today.getTime() }, 0, providerConnection.id));
  assert(claimImage({ ...layoutHistory, window: 'fixture-match:match_screen', requestedAt: today.getTime() + 1 }, 1, providerConnection.id));
  assert.equal(previousPromptIndex({ ...layoutHistory, window: 'fixture-next', requestedAt: tomorrow.getTime() }), 0);
  assert.equal(previousPromptIndex({ ...layoutHistory, window: 'fixture-next:match_screen', requestedAt: tomorrow.getTime() }), 1);

  const timeoutConnection = saveAiConnection({ ...connectionConfig, name: 'Context timeout fixture' });
  const stuckCalendar = createSource({ name: 'Unresponsive calendar', providerId: 'test_context', category: 'calendar',
    config: { calendar: true, holdCalendar: true } });
  const timeoutArtwork = artwork('Artwork with slow context', timeoutConnection.id, 'Draw in {{calendar.title}}.',
    { calendarSourceId: stuckCalendar.id });
  const calendarRequested = Promise.withResolvers();
  const calendarCancelled = Promise.withResolvers();
  const contextDeadline = new AbortController();
  const originalTimeout = AbortSignal.timeout;
  const timeouts = t.mock.method(AbortSignal, 'timeout', delay =>
    delay === 30_000 ? contextDeadline.signal : originalTimeout(delay));
  globalThis.inkstackFixtureHoldCalendar = signal => {
    calendarRequested.resolve(signal);
    return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => {
      calendarCancelled.resolve(signal.reason);
      reject(signal.reason);
    }, { once: true }));
  };
  const beforeTimeout = requests.mock.callCount();
  try {
    const pending = resolve(timeoutArtwork, today, true);
    assert.equal(await calendarRequested.promise, contextDeadline.signal);
    contextDeadline.abort(new DOMException('Context deadline elapsed', 'TimeoutError'));
    assert.equal(await calendarCancelled.promise, contextDeadline.signal.reason);
    assert.match((await pending).imageDataUrl, /^data:image\/png;base64,/);
    assert.equal(requests.mock.callCount(), beforeTimeout + 1);
    assert.equal(JSON.parse(requests.mock.calls[beforeTimeout].arguments[1].body).prompt, 'Draw in unavailable.');
  } finally {
    contextDeadline.abort();
    timeouts.mock.restore();
    delete globalThis.inkstackFixtureHoldCalendar;
  }

  const guardConnection = saveAiConnection({ ...connectionConfig, name: 'Manual generation guards', monthlyLimit: 5 });
  const capture = createSource({ name: 'Pending weather for relink', providerId: 'test_context', category: 'weather',
    config: { holdWeather: true } });
  const toUnlink = artwork('Unlinked artwork', guardConnection.id, 'Draw in {{weather.condition}}.',
    { weatherSourceId: capture.id });
  const guardScreen = createScreen({ name: 'Relink during image preparation', deviceId: device.id,
    templateId: 'full_frame', width: 40, height: 60, einkProcessingEnabled: false });
  updateDevice(layoutDevice.id, { enabled: false });
  startImageScheduler();
  try {
    await waitForImageScheduler();
    setScreenSourceLinks(guardScreen.id, [{ slotId: 'image', sourceId: toUnlink.id }]);
    const relinkStarted = Promise.withResolvers();
    const releaseRelink = Promise.withResolvers();
    globalThis.inkstackFixtureHoldWeather = () => { relinkStarted.resolve(); return releaseRelink.promise; };
    const beforeRelink = requests.mock.callCount();
    try {
      const generation = generateDevice(device.id, guardScreen.id, { prepareAi: true });
      await relinkStarted.promise;
      setScreenSourceLinks(guardScreen.id, [{ slotId: 'image', sourceId: base.id }]);
      releaseRelink.resolve();
      assert.deepEqual(await generation, { success: true });
      assert.equal(requests.mock.callCount(), beforeRelink, 'the removed source never reaches OpenAI');
    } finally {
      releaseRelink.resolve();
      delete globalThis.inkstackFixtureHoldWeather;
    }

    const newRemix = createSource({ name: 'Unprepared replacement remix', providerId: 'ai_photo_remix', category: 'image',
      config: { ...handoff, connectionId: guardConnection.id, imageSourceId: base.id } });
    const queueEntered = Promise.withResolvers();
    const releaseQueue = Promise.withResolvers();
    const blocked = withDeviceQueue(device.id, () => {
      queueEntered.resolve();
      return releaseQueue.promise;
    });
    try {
      await queueEntered.promise;
      const generation = generateDevice(device.id, guardScreen.id, { prepareAi: true });
      await setImmediate();
      setScreenSourceLinks(guardScreen.id, [{ slotId: 'image', sourceId: newRemix.id }]);
      releaseQueue.resolve();
      assert.match((await generation).error, /No image ready from "Unprepared replacement remix"/);
      assert.equal(requests.mock.callCount(), beforeRelink, 'a newly linked remix never publishes its original as manual success');
    } finally {
      releaseQueue.resolve();
      await blocked;
    }

    const stopDevice = createDevice({ name: 'Stopped generation' });
    for (const name of ['A', 'B']) {
      const pendingArt = artwork('Stopped generation ' + name, guardConnection.id, 'Draw today.');
      const pendingScreen = createScreen({ name, deviceId: stopDevice.id, templateId: 'full_frame', width: 40, height: 60 });
      setScreenSourceLinks(pendingScreen.id, [{ slotId: 'image', sourceId: pendingArt.id }]);
    }
    let shouldStart = true;
    const activeRequest = Promise.withResolvers();
    const releaseActive = Promise.withResolvers();
    holdImage = releaseActive.promise;
    imageStarted = activeRequest.resolve;
    try {
      const generation = generateDevice(stopDevice.id, undefined, {
        prepareAi: true, canPrepare: () => shouldStart, shouldStart: () => shouldStart,
      });
      await activeRequest.promise;
      assert(hasActiveImageRequest({ connectionId: guardConnection.id }), 'removing a connection is blocked during its paid request');
      shouldStart = false;
      releaseActive.resolve();
      assert.deepEqual(await generation, { success: true });
      assert.equal(requests.mock.callCount(), beforeRelink + 1, 'stopping during one screen prevents preparation of the next');
    } finally {
      releaseActive.resolve();
      holdImage = undefined;
      imageStarted = undefined;
    }

    const boundaryConnection = saveAiConnection({ ...connectionConfig, name: 'Queued render boundary fixture' });
    const cachedArt = artwork('Artwork for the previous hour', boundaryConnection.id, 'Draw today.',
      { cadence: { unit: 'hour', interval: 1 } });
    const boundaryDevice = createDevice({ name: 'Queued render boundary' });
    const boundaryScreen = createScreen({ name: 'Queued render boundary', deviceId: boundaryDevice.id,
      templateId: 'full_frame', width: 40, height: 60, einkProcessingEnabled: false });
    setScreenSourceLinks(boundaryScreen.id, [{ slotId: 'image', sourceId: cachedArt.id }]);
    const beforeHour = new Date('2026-12-07T12:59:59Z');
    assert((await resolve(cachedArt, beforeHour, true))?.imageDataUrl);
    const renderBlocked = Promise.withResolvers();
    const releaseRender = Promise.withResolvers();
    const blocker = withDeviceQueue(boundaryDevice.id, () => {
      renderBlocked.resolve();
      return releaseRender.promise;
    });
    await renderBlocked.promise;
    const NativeDate = Date;
    let instant = beforeHour.getTime();
    globalThis.Date = class extends NativeDate {
      constructor(...values) { super(...(values.length ? values : [instant])); }
      static now() { return instant; }
    };
    try {
      const dispatchesBeforeRender = requests.mock.callCount();
      const generation = generateDevice(boundaryDevice.id, boundaryScreen.id, { prepareAi: true });
      await setImmediate();
      instant += 2_000;
      releaseRender.resolve();
      assert.match((await generation).error, /No image ready from "Artwork for the previous hour"/);
      assert.equal(requests.mock.callCount(), dispatchesBeforeRender, 'the earlier cached image cannot publish after the hour changes');

      instant = NativeDate.parse('2026-12-07T13:59:59Z');
      async function generateAcrossBoundary(screenId) {
        const requestStarted = Promise.withResolvers();
        const responseReady = Promise.withResolvers();
        imageStarted = requestStarted.resolve;
        holdImage = responseReady.promise;
        try {
          const paidGeneration = generateDevice(boundaryDevice.id, screenId, { prepareAi: true });
          await Promise.race([requestStarted.promise, paidGeneration.then(() => assert.fail('Expected an image request'))]);
          instant += 2_000;
          responseReady.resolve();
          assert.deepEqual(await paidGeneration, { success: true }, 'the job can publish the exact image it just paid for');
        } finally {
          responseReady.resolve();
          imageStarted = undefined;
          holdImage = undefined;
        }
      }
      generatedPng = blueEvent;
      try {
        await generateAcrossBoundary(boundaryScreen.id);
      } finally {
        generatedPng = green;
      }
      assert.equal(requests.mock.callCount(), dispatchesBeforeRender + 1);
      const frameOutput = path.join(config, 'output', boundaryDevice.id, boundaryScreen.id + '.png');
      const framePng = PNG.sync.read(await readFile(frameOutput));
      assert.deepEqual([...framePng.data.subarray(0, 3)], [0, 0, 255], 'Full Frame publishes the newly paid PNG');

      const hubRemix = createSource({ name: 'Hub boundary remix', providerId: 'ai_photo_remix', category: 'image',
        config: { ...handoff, connectionId: boundaryConnection.id, imageSourceId: base.id,
          cadence: { unit: 'hour', interval: 1 } } });
      const boundaryHub = createScreen({ name: 'Hub boundary', deviceId: boundaryDevice.id, templateId: 'hub',
        width: 40, height: 60, einkProcessingEnabled: false, templateSettings: { imageEnabled: true } });
      setScreenSourceLinks(boundaryHub.id, [{ slotId: 'image', sourceId: hubRemix.id }]);
      instant = NativeDate.parse('2026-12-07T14:59:59Z');
      await generateAcrossBoundary(boundaryHub.id);
      assert.equal(requests.mock.callCount(), dispatchesBeforeRender + 2);
      const hubOutput = path.join(config, 'output', boundaryDevice.id, boundaryHub.id + '.png');
      const hubPng = PNG.sync.read(await readFile(hubOutput));
      assert.deepEqual([...hubPng.data.subarray(0, 3)], [0, 255, 0], 'Hub uses the paid remix ahead of the original');
      setScreenSourceLinks(boundaryHub.id, []);
    } finally {
      globalThis.Date = NativeDate;
      releaseRender.resolve();
      await blocker;
      setScreenSourceLinks(boundaryScreen.id, []);
    }
  } finally {
    stopImageScheduler();
    await waitForImageScheduler();
  }

  const paidArtwork = artwork('Artwork when cost recording fails', guardConnection.id, 'Draw today.');
  const db = getDb();
  const archivesForConnection = () => db.prepare('SELECT id, pending_png FROM ai_image_archive WHERE connection_id = ?')
    .all(guardConnection.id);
  const archiveIdsBefore = new Set(archivesForConnection().map(row => row.id));
  db.exec("CREATE TEMP TRIGGER fixture_cost_write_failure BEFORE UPDATE OF estimated_cost_microusd ON ai_usage BEGIN SELECT RAISE(ABORT, 'fixture accounting failure'); END");
  try {
    assert.match((await resolve(paidArtwork, today, true)).imageDataUrl, /^data:image\/png;base64,/);
    assert.deepEqual(recentImageAttempt(paidArtwork.id), { ready: 1, error: null });
  } finally {
    db.exec('DROP TRIGGER fixture_cost_write_failure');
  }
  const readyGuard = { slotId: 'image', sourceId: paidArtwork.id, sourceUpdatedAt: paidArtwork.updatedAt,
    templateId: guardScreen.templateId, ...photoSelection(guardScreen), message: 'The original preparation was interrupted' };
  setScreenSourceLinks(guardScreen.id, [{ slotId: 'image', sourceId: paidArtwork.id }]);
  const recoveredFrame = await generateScreen(device, guardScreen, today, [readyGuard]);
  assert.equal(recoveredFrame.success, true, recoveredFrame.error);
  assert.deepEqual([...PNG.sync.read(recoveredFrame.imageBuffer).data.subarray(0, 3)], [0, 255, 0],
    'a generated image that became ready after preparation can still publish');

  const archiveDir = path.join(config, 'ai-images');
  const newArchives = archivesForConnection().filter(row => !archiveIdsBefore.has(row.id));
  assert.equal(newArchives.length, 1, 'this paid request is archived even when cost recording fails');
  const [archived] = newArchives;
  assert.equal(archived.pending_png, null);
  async function fileFor(id) {
    return (await readdir(archiveDir)).find(file => file.endsWith('-' + id + '.png'));
  }
  const generatedFile = await fileFor(archived.id);
  assert.match(generatedFile, /^\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9]{32}\.png$/);
  assert.deepEqual(await readFile(path.join(archiveDir, generatedFile)), green);

  const { queueImageArchive, flushArchiveImage, maintainImageArchive, removeInterruptedArchiveWrites } =
    await import('../dist/ai/imageArchive.js');
  const interruptedFile = path.join(archiveDir, generatedFile + '.01234567-89ab-4def-8123-456789abcdef.tmp');
  const unrelatedFile = path.join(archiveDir, 'unrelated.png.tmp');
  await Promise.all([writeFile(interruptedFile, green), writeFile(unrelatedFile, blueEvent)]);
  await removeInterruptedArchiveWrites();
  await assert.rejects(readFile(interruptedFile), { code: 'ENOENT' });
  assert.deepEqual(await readFile(unrelatedFile), blueEvent);
  assert.deepEqual(await readFile(path.join(archiveDir, generatedFile)), green);
  await rm(unrelatedFile);
  const archiveConnection = saveAiConnection({ ...connectionConfig, name: 'Archive retry fixture' });
  const pendingArchive = queueImageArchive(blueEvent, archiveConnection.id, 0);
  await rename(archiveDir, archiveDir + '-temporarily-hidden');
  await writeFile(archiveDir, 'fixture path obstruction');
  try {
    await assert.rejects(flushArchiveImage(pendingArchive));
    assert.deepEqual(db.prepare('SELECT pending_png FROM ai_image_archive WHERE id = ?').pluck().get(pendingArchive), blueEvent);
  } finally {
    await rm(archiveDir);
    await rename(archiveDir + '-temporarily-hidden', archiveDir);
  }
  const archiveSignal = new AbortController().signal;
  const retryTime = db.prepare('SELECT retry_after FROM ai_image_archive WHERE id = ?').pluck().get(pendingArchive);
  const beforeRetry = retryTime - 1;
  const archiveClock = t.mock.method(Date, 'now', () => beforeRetry);
  const newerArchive = queueImageArchive(green, archiveConnection.id, 0);
  archiveClock.mock.restore();
  await maintainImageArchive(false, archiveSignal, beforeRetry);
  assert.equal(await fileFor(pendingArchive), undefined, 'a failed archive waits before retrying');
  assert(await fileFor(newerArchive), 'the failed archive cannot block a newer entry');
  await maintainImageArchive(false, archiveSignal, retryTime);
  const recoveredFile = await fileFor(pendingArchive);
  assert.deepEqual(await readFile(path.join(archiveDir, recoveredFile)), blueEvent);
  assert.equal(db.prepare('SELECT pending_png FROM ai_image_archive WHERE id = ?').pluck().get(pendingArchive), null);

  const archiveUpdate = { ...connectionConfig, name: archiveConnection.name, retentionDays: 1 };
  assert.equal(saveAiConnection(archiveUpdate, getAiConnection(archiveConnection.id)).retentionDays, 1);
  assert.equal(saveAiConnection({ ...connectionConfig, name: archiveConnection.name },
    getAiConnection(archiveConnection.id)).retentionDays, 1);
  db.prepare('DELETE FROM ai_connections WHERE id = ?').run(archiveConnection.id);
  db.prepare('DELETE FROM sources WHERE id = ?').run(paidArtwork.id);
  await writeFile(path.join(archiveDir, 'leave-alone.png'), green);
  const future = Date.now() + 3 * 86_400_000;
  const recoveredPath = path.join(archiveDir, recoveredFile);
  await rm(recoveredPath);
  await mkdir(recoveredPath);
  assert.equal(await maintainImageArchive(true, archiveSignal, future), false, 'an unfinished expiry pass reports a retry');
  await rm(recoveredPath, { recursive: true });
  await writeFile(recoveredPath, blueEvent);
  assert.equal(await maintainImageArchive(true, archiveSignal, future), true);
  assert.equal(await fileFor(pendingArchive), undefined, 'expiry applies to existing files and survives connection removal');
  assert.equal(await fileFor(archived.id), generatedFile, 'zero-day archives stay forever');
  assert.deepEqual(await readFile(path.join(archiveDir, 'leave-alone.png')), green);

  const guardUpdate = { ...connectionConfig, name: guardConnection.name };
  saveAiConnection({ ...guardUpdate, retentionDays: 1 }, getAiConnection(guardConnection.id));
  const expiryInProgress = maintainImageArchive(true, archiveSignal, future);
  saveAiConnection({ ...guardUpdate, retentionDays: 0 }, getAiConnection(guardConnection.id));
  await expiryInProgress;
  assert.equal(await fileFor(archived.id), generatedFile, 'cleanup rechecks a retention edit made after it starts');
  assert(fallbackImage({ ...newer, requestedAt: future }), 'archive expiry leaves the display cache alone');

  const expiredBeforeWriting = queueImageArchive(blueEvent, guardConnection.id, 1);
  await maintainImageArchive(false, archiveSignal, future);
  assert.equal(await fileFor(expiredBeforeWriting), undefined, 'an expired pending image is never published');

  const blockedArchive = artwork('Artwork when the archive insert fails', guardConnection.id, 'Draw today.');
  const beforeBlockedArchive = new Set(archivesForConnection().map(row => row.id));
  db.exec("CREATE TEMP TRIGGER fixture_archive_insert_failure BEFORE INSERT ON ai_image_archive BEGIN SELECT RAISE(ABORT, 'fixture archive insert failure'); END");
  try {
    assert.match((await resolve(blockedArchive, today, true)).imageDataUrl, /^data:image\/png;base64,/);
    assert.deepEqual(recentImageAttempt(blockedArchive.id), { ready: 1, error: null });
    assert.equal(archivesForConnection().length, beforeBlockedArchive.size);
  } finally {
    db.exec('DROP TRIGGER fixture_archive_insert_failure');
  }
  const originalRequests = requests.mock.callCount();
  await maintainImageArchive(false, archiveSignal);
  const blockedRecovery = archivesForConnection().find(row => !beforeBlockedArchive.has(row.id));
  assert(blockedRecovery);
  assert.deepEqual(await readFile(path.join(archiveDir, await fileFor(blockedRecovery.id))), green);
  assert.equal(requests.mock.callCount(), originalRequests, 'retry archives the cached PNG without requesting another image');


  const coordinated = saveAiConnection({ ...connectionConfig, name: 'Coordinated preparation', monthlyLimit: 12 });
  const heldWeatherSource = name => createSource({ name, providerId: 'test_context', category: 'weather', config: { holdWeather: true } });
  const joinedWeather = heldWeatherSource('Shared preparation weather');
  const joinedArtwork = artwork('Shared preparation', coordinated.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: joinedWeather.id });
  const staleWeather = heldWeatherSource('Changed preparation weather');
  const staleArtwork = artwork('Stale forecast', coordinated.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: staleWeather.id });
  const scheduledWeather = heldWeatherSource('Unlinked scheduled weather');
  const scheduledArtwork = artwork('Unlinked scheduled artwork', coordinated.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: scheduledWeather.id });
  async function holdWeather(run) {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    globalThis.inkstackFixtureHoldWeather = () => { entered.resolve(); return release.promise; };
    try {
      await run(entered.promise, release.resolve);
    } finally {
      release.resolve();
      delete globalThis.inkstackFixtureHoldWeather;
    }
  }
  const switchWeather = heldWeatherSource('Rotation winner weather');
  const firstWinner = artwork('Initial rotation winner', coordinated.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: switchWeather.id });
  const newWinner = artwork('New rotation winner', coordinated.id, 'Draw today.');
  updateSource(newWinner.id, { enabled: false });
  const switchingRotation = createSource({ name: 'Switching rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [] } });
  const dayKey = 'day:1:' + Math.floor(today.getTime() / 86_400_000);
  const newWinnerFirst = createHash('sha256').update(switchingRotation.id + ':' + dayKey).digest().readUInt32BE(0) < 2 ** 31;
  const orderedChoices = newWinnerFirst ? [newWinner, firstWinner] : [firstWinner, newWinner];
  const updatedRotation = updateSource(switchingRotation.id, { config: { ...switchingRotation.config,
    choices: orderedChoices.map(source => ({ sourceId: source.id, weight: 1 })) } });
  const beforeSwitch = requests.mock.callCount();
  await holdWeather(async (entered, release) => {
    const pending = resolveImageSource(updatedRotation, portrait, today, 'UTC', new AbortController().signal, true);
    await entered;
    updateSource(newWinner.id, { enabled: true });
    release();
    await assert.rejects(pending, /changed during image preparation/);
  });
  assert.equal(requests.mock.callCount(), beforeSwitch, 'an obsolete rotation winner never consumes a request');
  assert((await resolveImageSource(updatedRotation, portrait, today, 'UTC', new AbortController().signal, true)).imageDataUrl);
  assert.equal(requests.mock.callCount(), beforeSwitch + 1, 'the replacement winner can be prepared');

  const stuckReference = createSource({ name: 'Unresponsive reference photo', providerId: 'test_context',
    category: 'image', config: { holdWeather: true } });
  const timedRemix = createSource({ name: 'Timed remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...handoff, connectionId: coordinated.id, imageSourceId: stuckReference.id } });
  const beforePhotoTimeout = requests.mock.callCount();
  const photoDeadline = new AbortController();
  const realTimeout = AbortSignal.timeout;
  const photoTimeouts = t.mock.method(AbortSignal, 'timeout', delay =>
    delay === 60_000 ? photoDeadline.signal : realTimeout(delay));
  try {
    await holdWeather(async entered => {
      const pending = resolveImageSource(timedRemix, portrait, today, 'Europe/London', new AbortController().signal, true);
      await entered;
      photoDeadline.abort(new DOMException('Photo read deadline elapsed', 'TimeoutError'));
      await assert.rejects(pending, /Timed out reading a photo for the remix/);
    });
    assert.equal(requests.mock.callCount(), beforePhotoTimeout, 'a stuck reference does not send a paid request');
  } finally {
    photoTimeouts.mock.restore();
  }

  const staleReferenceConnection = saveAiConnection({ ...connectionConfig, name: 'Changed reference connection' });
  const staleReference = createSource({ name: 'Changing reference remix', providerId: 'ai_photo_remix', category: 'image',
    config: { ...handoff, connectionId: staleReferenceConnection.id, imageSourceId: stuckReference.id } });
  const beforeStaleReference = requests.mock.callCount();
  await holdWeather(async (entered, release) => {
    const pending = resolveImageSource(staleReference, portrait, today, 'UTC', new AbortController().signal, true);
    await entered;
    updateSource(staleReference.id, { config: { ...staleReference.config, imageSourceId: greenReference.id } });
    release();
    await assert.rejects(pending, /source changed during preparation/);
  });
  assert.equal(recentImageAttempt(staleReference.id), undefined, 'a failing obsolete reference does not set a retry delay');
  const currentRemix = getSourceById(staleReference.id);
  const readNow = await resolveImageSource(currentRemix, portrait, today, 'UTC', new AbortController().signal);
  assert(readNow?.imageDataUrl, 'the scheduler can prepare the replacement reference immediately');
  assert.equal(requests.mock.callCount(), beforeStaleReference + 1);

  const revisionWeather = heldWeatherSource('Superseded prompt weather');
  const revisionConnection = saveAiConnection({ ...connectionConfig, name: 'Superseded prompt connection' });
  const revisionSource = artwork('Superseded prompt', revisionConnection.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: revisionWeather.id });
  const beforeRevision = requests.mock.callCount();
  await holdWeather(async (entered, release) => {
    const pending = resolve(revisionSource, today, true);
    await entered;
    const revision = updateSource(revisionSource.id, { config: { ...revisionSource.config, weatherSourceId: undefined,
      prompts: [{ text: 'Draw today.', enabled: true }] } });
    const replaced = resolveImageSource(revision, portrait, today, 'Europe/London', new AbortController().signal, true);
    release();
    await pending;
    assert((await replaced)?.imageDataUrl, 'manual generation starts work for the new prompt revision');
  });
  assert.equal(requests.mock.callCount(), beforeRevision + 1, 'only the current prompt revision dispatches');

  const windowWeather = heldWeatherSource('Cadence boundary weather');
  const windowConnection = saveAiConnection({ ...connectionConfig, name: 'Cadence boundary fixture' });
  const windowArtwork = artwork('Hourly rotation artwork', windowConnection.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: windowWeather.id });
  const hourlyRotation = createSource({ name: 'Hourly boundary rotation', providerId: 'image_rotation', category: 'image',
    config: { cadence: { interval: 1, unit: 'hour' }, events: [], choices: [
      { sourceId: windowArtwork.id, weight: 1 }, { sourceId: greenReference.id, weight: 0 },
    ] } });
  const beforeBoundary = requests.mock.callCount();
  let liveTime = today;
  const prepareWindow = () => resolveImageSource(hourlyRotation, portrait, liveTime, 'UTC', new AbortController().signal, true,
    undefined, undefined, { dispatchClock: () => liveTime });
  await holdWeather(async (entered, release) => {
    const pending = prepareWindow();
    await entered;
    liveTime = new Date(today.getTime() + 3_600_000);
    release();
    await assert.rejects(pending, /The image schedule changed during preparation\. Generate again\./);
  });
  assert.equal(requests.mock.callCount(), beforeBoundary, 'an expired regular window never consumes a request');
  assert((await prepareWindow())?.imageDataUrl);
  assert.equal(requests.mock.callCount(), beforeBoundary + 1, 'the new window can dispatch');

  for (const enabled of getEnabledDevices()) updateDevice(enabled.id, { enabled: false });
  const { getSettings, setSetting } = await import('../dist/db/repos/settingsRepo.js');
  const timezoneWeather = heldWeatherSource('Timezone boundary weather');
  const timezoneConnection = saveAiConnection({ ...connectionConfig, name: 'Timezone boundary fixture' });
  const timezoneArtwork = artwork('Timezone boundary artwork', timezoneConnection.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: timezoneWeather.id });
  const timezoneScreen = createScreen({ name: 'Timezone boundary', deviceId: device.id,
    templateId: 'full_frame', width: 40, height: 60 });
  setScreenSourceLinks(timezoneScreen.id, [{ slotId: 'image', sourceId: timezoneArtwork.id }]);
  const previousTimezone = getSettings().timezone;
  const beforeTimezone = requests.mock.callCount();
  startImageScheduler();
  try {
    await waitForImageScheduler();
    setSetting('timezone', 'UTC');
    await holdWeather(async (entered, release) => {
      const pending = prepareManualScreenImages(timezoneScreen, new Date());
      await Promise.race([entered, pending.then(() => assert.fail('Preparation ended before the timezone changed'))]);
      setSetting('timezone', 'America/Los_Angeles');
      release();
      const failures = await pending;
      assert.match(failures[0]?.message ?? '', /schedule changed during preparation/);
    });
    assert.equal(requests.mock.callCount(), beforeTimezone, 'changing the app timezone invalidates in-flight preparation before charging');
  } finally {
    stopImageScheduler();
    await waitForImageScheduler();
    setSetting('timezone', previousTimezone);
    setScreenSourceLinks(timezoneScreen.id, []);
  }

  const lateEventWeather = heldWeatherSource('Event day expiration weather');
  const lateEventConnection = saveAiConnection({ ...connectionConfig, name: 'Event day expiration fixture' });
  const lateEventArt = artwork('Event day expiration artwork', lateEventConnection.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: lateEventWeather.id });
  const expiringEvent = createSource({ name: 'Event expiration rotation', providerId: 'image_rotation', category: 'image',
    config: { ...rotation.config, events: [{ calendarSourceId: calendar.id, title: "Alex's birthday", imageSourceId: lateEventArt.id }] } });
  const beforeEventExpiry = requests.mock.callCount();
  let eventClock = today;
  await holdWeather(async (entered, release) => {
    const pending = resolveImageSource(expiringEvent, portrait, today, 'UTC', new AbortController().signal, true,
      undefined, undefined, { dispatchClock: () => eventClock });
    await entered;
    eventClock = tomorrow;
    release();
    await assert.rejects(pending, /schedule changed during preparation/);
  });
  assert.equal(requests.mock.callCount(), beforeEventExpiry, 'an expired event override never consumes a request');
  await resolveImageSource(expiringEvent, portrait, before, 'UTC', new AbortController().signal, false,
    undefined, undefined, { dispatchClock: () => before });
  assert.equal(requests.mock.callCount(), beforeEventExpiry + 1, 'next-day prewarming can still dispatch');
  assert((await resolvePreparedImage(expiringEvent, portrait, today, 'UTC'))?.imageDataUrl);

  const midnightWeather = heldWeatherSource('Local midnight weather');
  const midnightArt = artwork('Regular artwork at local midnight', lateEventConnection.id, 'Draw today. {{weather.condition}}',
    { weatherSourceId: midnightWeather.id });
  const midnightRotation = createSource({ name: 'Hourly rotation at local midnight', providerId: 'image_rotation', category: 'image',
    config: { cadence: { interval: 1, unit: 'hour' },
      choices: [{ sourceId: midnightArt.id, weight: 1 }, { sourceId: greenReference.id, weight: 0 }],
      events: expiringEvent.config.events } });
  let midnightClock = new Date('2026-12-05T18:29:59Z');
  const beforeLocalMidnight = requests.mock.callCount();
  const prepareMidnight = () => resolveImageSource(midnightRotation, portrait, midnightClock, 'Asia/Kolkata',
    new AbortController().signal, true, undefined, undefined, { dispatchClock: () => midnightClock });
  await holdWeather(async (entered, release) => {
    const pending = prepareMidnight();
    await entered;
    midnightClock = new Date('2026-12-05T18:30:01Z');
    release();
    await assert.rejects(pending, /schedule changed during preparation/);
  });
  assert.equal(requests.mock.callCount(), beforeLocalMidnight, 'a regular choice cannot spend a request after the local day changes');
  assert((await prepareMidnight())?.imageDataUrl, 'the new local day can dispatch its event override');
  assert.equal(requests.mock.callCount(), beforeLocalMidnight + 1);

  const beforeJoin = requests.mock.callCount();
  await holdWeather(async (entered, release) => {
    let assigned = true;
    const signal = new AbortController().signal;
    const first = resolveImageSource(joinedArtwork, portrait, today, 'Europe/London', signal, true, undefined, () => assigned);
    await entered;
    const second = resolveImageSource(joinedArtwork, portrait, today, 'Europe/London', signal, true, undefined, () => true);
    assigned = false;
    release();
    assert((await first).imageDataUrl);
    assert((await second).imageDataUrl);
  });
  assert.equal(requests.mock.callCount(), beforeJoin + 1, 'one still-assigned requester keeps the shared work alive');

  await holdWeather(async (entered, release) => {
    const stale = resolveImageSource(staleArtwork, portrait, today, 'Europe/London', new AbortController().signal, true);
    await entered;
    updateSource(staleWeather.id, { config: { holdWeather: false } });
    release();
    await assert.rejects(stale, /source changed during preparation/);
  });
  assert.equal(requests.mock.callCount(), beforeJoin + 1, 'stale prompt data never spends a request');

  const scheduledDeviceToUnlink = createDevice({ name: 'Scheduled assignment' });
  const scheduledScreenToUnlink = createScreen({ name: 'Scheduled assignment', deviceId: scheduledDeviceToUnlink.id,
    templateId: 'full_frame', width: 40, height: 60 });
  setScreenSourceLinks(scheduledScreenToUnlink.id, [{ slotId: 'image', sourceId: scheduledArtwork.id }]);
  await holdWeather(async (entered, release) => {
    try {
      startImageScheduler();
      await entered;
      setScreenSourceLinks(scheduledScreenToUnlink.id, []);
      release();
      await waitForImageScheduler();
      assert.equal(requests.mock.callCount(), beforeJoin + 1, 'scheduled preparation rechecks the assignment before charging');
    } finally {
      stopImageScheduler();
      release();
      await waitForImageScheduler();
    }
  });

  const cadence = { rootId: joinedArtwork.id, sourceId: joinedArtwork.id, orientation: 'square', isEvent: 0 };
  const weekly = { ...cadence, window: 'day:7:100', requestedAt: 100 };
  const daily = { ...cadence, window: 'day:1:701', requestedAt: 200 };
  const dailyNext = { ...cadence, window: 'day:1:702', requestedAt: 300 };
  for (const key of [weekly, daily, dailyNext]) {
    assert(claimImage(key, 0, coordinated.id));
    finishImage(key, green);
  }
  db.prepare("UPDATE ai_image_attempts SET updated_at = '2000-01-01 00:00:00' WHERE source_id = ? AND orientation = 'square'")
    .run(joinedArtwork.id);
  pruneImageAttempts();
  const remaining = db.prepare("SELECT window FROM ai_image_attempts WHERE source_id = ? AND orientation = 'square' AND png IS NOT NULL ORDER BY window")
    .pluck().all(joinedArtwork.id);
  assert.deepEqual(remaining, [dailyNext.window, weekly.window], 'changing cadence keeps the earlier namespace’s latest PNG');

  const noPhoto = createSource({ name: 'Empty original folder', providerId: 'test_context', category: 'image' });
  const goodPhoto = createSource({ name: 'Fallback original', providerId: 'test_context', category: 'image',
    config: { imageDataUrl: asDataUrl(green) } });
  const originalRotation = createSource({ name: 'Originals only', providerId: 'image_rotation', category: 'image', config: {
    cadence: { unit: 'day', interval: 1 }, choices: [{ sourceId: noPhoto.id, weight: 1 }, { sourceId: goodPhoto.id, weight: 1 }], events: [],
  } });
  const firstEmptyDay = Array.from({ length: 30 }, (_, index) => new Date(Date.UTC(2026, 10, index + 1))).find(date =>
    createHash('sha256').update(originalRotation.id + ':day:1:' + date.getTime() / 86_400_000).digest().readUInt32BE(0) < 2 ** 31);
  assert(firstEmptyDay, 'fixture includes a day when the empty source is selected');
  assert.equal((await resolvePreparedImage(originalRotation, portrait, firstEmptyDay, 'UTC')).imageDataUrl, asDataUrl(green));


  const paidBeforePricing = artwork('Paid image before pricing', coordinated.id, 'Draw today.');
  const pricingEntered = Promise.withResolvers();
  const releasePricing = Promise.withResolvers();
  holdCatalog = () => { pricingEntered.resolve(); return releasePricing.promise; };
  const pricingTime = Date.now() + 2 * 86_400_000;
  const pricingClock = t.mock.method(Date, 'now', () => pricingTime);
  const paid = resolve(paidBeforePricing, today, true);
  try {
    await pricingEntered.promise;
    await setImmediate();
    assert.deepEqual(recentImageAttempt(paidBeforePricing.id), { ready: 1, error: null },
      'the paid PNG is already saved while pricing is pending');
  } finally {
    holdCatalog = undefined;
    releasePricing.resolve();
    await paid;
    pricingClock.mock.restore();
  }

  const firstEventArt = artwork('First hourly event artwork', coordinated.id, 'Draw an event.');
  const secondEventArt = artwork('Second hourly event artwork', coordinated.id, 'Draw an event.');
  const hourly = createSource({ name: 'Hourly event rotation', providerId: 'image_rotation', category: 'image', config: {
    cadence: { unit: 'hour', interval: 1 }, choices: [
      { sourceId: firstEventArt.id, weight: 1 }, { sourceId: secondEventArt.id, weight: 1 },
    ], events: [],
  } });
  const hourlyEvent = createSource({ name: 'Hourly calendar override', providerId: 'image_rotation', category: 'image', config: {
    ...rotation.config, events: [{ ...rotation.config.events[0], imageSourceId: hourly.id }],
  } });
  const beforeHourly = requests.mock.callCount();
  await resolve(hourlyEvent, before, true);
  assert.equal(requests.mock.callCount(), beforeHourly + 1);
  for (const hours of [0, 6, 12, 18, 23]) {
    const at = new Date(new Date(fixtureDay + 'T00:00:00Z').getTime() + hours * 3_600_000);
    assert((await resolvePreparedImage(hourlyEvent, portrait, at, 'UTC'))?.imageDataUrl,
      'the event keeps its prepared choice as the hour changes');
  }
  assert.equal(requests.mock.callCount(), beforeHourly + 1);

});
