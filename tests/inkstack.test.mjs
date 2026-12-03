import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, mkdir, open, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import Database from 'better-sqlite3';
import { PNG } from 'pngjs';
import { csrfRequests } from './csrf-requests.mjs';

test('restoring a plaintext SMB password requires the migration-capable release', async () => {
  const { openSourceCredential } = await import('../dist/storage/sourceSecrets.js');
  assert.throws(
    () => openSourceCredential({
      id: 'restored-source', providerId: 'smb_folder', config: { password: 'synthetic-old-password' },
    }, 'password'),
    /saved SMB password uses an old format/,
  );
});

test('redaction omits declared secrets and stored credential envelopes', async () => {
  const { registerProviderPlugin } = await import('../dist/plugins/registry.js');
  const { redactSourceConfig } = await import('../dist/storage/sourceSecrets.js');
  const providerId = 'redaction_fixture';
  registerProviderPlugin({
    id: providerId,
    manifest: { fields: [{ id: 'declaredCredential', type: 'secret' }] },
  });
  const encrypted = { version: 2, iv: 'fixture', tag: 'fixture', data: 'fixture' };
  const config = { ordinary: false, count: 0, declaredCredential: 'example', legacyCredential: encrypted };
  assert.deepEqual(redactSourceConfig({ id: 'fixture', providerId, config }), { ordinary: false, count: 0 });
  assert.equal(config.declaredCredential, 'example');
  assert.equal(config.legacyCredential, encrypted);
});

test('font migration replaces retired selections and preserves other font stacks', async () => {
  const db = new Database(':memory:');
  try {
    db.exec(await readFile('migrations/001_initial.sql', 'utf8'));
    const device = db.prepare('INSERT INTO devices (id, name, default_font_family) VALUES (?, ?, ?)');
    const screen = db.prepare(`
      INSERT INTO screens (id, device_id, name, width, height, template_id, font_family_override, public_token)
      VALUES (?, ?, ?, 800, 480, 'calendar', ?, ?)
    `);
    for (const font of ['Source Sans 3', 'Inter', 'serif', 'Atkinson Hyperlegible Next', 'serif, sans-serif']) {
      device.run(font, font, font);
      screen.run(font, font, font, font, font);
    }
    db.exec(await readFile('migrations/011_replace_calendar_fonts.sql', 'utf8'));
    assert.deepEqual(db.prepare('SELECT default_font_family AS font FROM devices ORDER BY rowid').pluck().all(),
      ['sans-serif', 'sans-serif', 'Bitter', 'Atkinson Hyperlegible Next', 'serif, sans-serif']);
    assert.deepEqual(db.prepare('SELECT font_family_override AS font FROM screens ORDER BY rowid').pluck().all(),
      [null, null, 'Bitter', 'Atkinson Hyperlegible Next', 'serif, sans-serif']);
  } finally {
    db.close();
  }
});

test('admin can publish a screen and a failed render preserves the current PNG', { timeout: 150_000 }, async t => {
  const workspace = process.cwd();
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-test-'));
  let calendar;
  let browser;
  let server;
  let serverClosed;
  t.after(async () => {
    const results = await Promise.allSettled([
      browser?.close(),
      stopServer(),
      calendar?.listening && new Promise((resolve, reject) => calendar.close(error => error ? reject(error) : resolve())),
    ]);
    await rm(directory, { recursive: true, force: true });
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (failures.length) throw new AggregateError(failures, 'Could not stop the Inkstack fixtures');
  });
  const app = path.join(directory, 'app');
  const config = path.join(directory, 'config');
  const providerDir = path.join(config, 'providers', 'fixture_provider');
  const forecastDir = path.join(config, 'providers', 'fixture_weather');
  const templateDir = path.join(config, 'templates', 'fixture_template');
  const fonts = path.join(config, 'fonts');
  await Promise.all([providerDir, forecastDir, templateDir, fonts].map(folder => mkdir(folder, { recursive: true })));
  const plugin = { name: 'Fixture', description: 'Integration test', version: '1.0.0' };
  await Promise.all([
    writeFile(path.join(providerDir, 'manifest.json'), JSON.stringify({
      ...plugin, id: 'fixture_provider', category: 'custom',
      fields: [{ id: 'enabled', label: 'Enabled', type: 'boolean', default: true }],
    })),
    writeFile(path.join(providerDir, 'fixture_provider.js'),
      'export async function fetchData(config) {return { text: config.enabled ? "A typeface test" : "Unexpected default" };}'),
    writeFile(path.join(forecastDir, 'manifest.json'), JSON.stringify({
      ...plugin, id: 'fixture_weather', category: 'weather', fields: [],
    })),
    writeFile(path.join(forecastDir, 'fixture_weather.js'), [
      'export async function fetchData() { throw new Error("Current weather is unavailable"); }',
      'export async function fetchForecast() { return { temperatureUnit: "°C", forecast: { low: 8, high: 12, status: "Rain" } }; }',
    ].join('\n')),
    writeFile(path.join(templateDir, 'manifest.json'), JSON.stringify({
      ...plugin, id: 'fixture_template', slots: [{ slotId: 'message', category: 'custom', min: 1, max: 1 }],
      settings: [{ id: 'style', label: 'Style', type: 'enum', options: ['plain', 'bold'] }],
    })),
    writeFile(path.join(templateDir, 'index.html'), [
      '<!doctype html><style>@font-face { font-family: NetworkFixture; src: url(https://font-fixture.invalid/font.woff2); }</style>',
      '<body><div></div><script>',
      'let blockedNetworkFont = false;',
      'document.addEventListener("securitypolicyviolation", event => {',
      '  if (event.effectiveDirective === "font-src") blockedNetworkFont = true;',
      '});',
      'document.fonts.load("16px NetworkFixture").catch(() => {});',
      'window.addEventListener("inkstack:layout-ready", () => {',
      '  if (!blockedNetworkFont) throw new Error("The renderer did not block the network font");',
      '});',
      "document.body.style.fontSize = 'var(--font-body)';",
      "document.querySelector('div').textContent = __INKSTACK_DATA__.message.text;",
      "if (new Intl.DateTimeFormat().resolvedOptions().locale === 'fr-FR' &&",
      "    new Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Los_Angeles')",
      "  document.body.style.backgroundColor = 'rgb(255, 0, 0)';",
      '</script>',
    ].join('\n')),
    copyFile(execFileSync('fc-match', ['-f', '%{file}', 'monospace'], { encoding: 'utf8' }),
      path.join(fonts, 'Fixture Mono.ttf')),
  ]);
  await copyFile(path.join(fonts, 'Fixture Mono.ttf'), path.join(fonts, '.Fixture Mono.ttf'));
  await mkdir(app);
  const binaries = path.join(app, 'firmware', 'seeed-ee04', 'gdep073e01');
  await mkdir(binaries, { recursive: true });
  for (const name of ['bootloader.bin', 'partitions.bin', 'boot-app.bin', 'application.bin']) {
    await writeFile(path.join(binaries, name), Buffer.from([0xe9, 1, 2, 3]));
  }
  await Promise.all([
    symlink(path.join(workspace, 'src/providers'), path.join(app, 'providers')),
    symlink(path.join(workspace, 'src/templates'), path.join(app, 'templates')),
    symlink(path.join(workspace, 'fonts'), path.join(app, 'fonts')),
    symlink(path.join(workspace, 'migrations'), path.join(app, 'migrations')),
    symlink(path.join(workspace, 'ui'), path.join(app, 'ui')),
  ]);

  function solidPhoto(width, height, rgb) {
    const png = new PNG({ width, height });
    png.data.fill(Buffer.from([...rgb, 255]));
    return PNG.sync.write(png);
  }
  const folder = path.join(directory, 'photos');
  await mkdir(folder);
  const red = [255, 0, 0];
  const blue = [0, 0, 255];
  const green = [0, 255, 0];
  const landscape = solidPhoto(12, 8, green);
  await Promise.all([
    writeFile(path.join(folder, 'a.png'), solidPhoto(8, 12, red)),
    writeFile(path.join(folder, 'b.png'), landscape),
    writeFile(path.join(folder, 'c.png'), solidPhoto(8, 12, blue)),
  ]);

  let sourceAvailable = true;
  calendar = createServer((request, response) => {
    if (request.url === '/landscape.png') {
      response.setHeader('Content-Type', 'image/png');
      response.end(landscape);
      return;
    }
    if (request.url === '/corrupt.png') {
      response.setHeader('Content-Type', 'image/png');
      response.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      return;
    }
    if (!sourceAvailable) {
      response.writeHead(503).end();
      return;
    }
    response.setHeader('Content-Type', 'text/calendar');
    response.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Inkstack//Fixture//EN\r\nEND:VCALENDAR\r\n');
  });
  calendar.listen(0, '127.0.0.1');
  await once(calendar, 'listening');

  async function stopServer() {
    if (server?.pid && server.exitCode === null && server.signalCode === null) server.kill();
    await serverClosed;
  }

  async function startServer(port = 0) {
    server = spawn(process.execPath, ['dist/index.js'], {
      env: { ...process.env, CONFIG_DIR: config, APP_DIR: app, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let startError;
    server.on('error', error => { startError = error; });
    serverClosed = new Promise(resolve => server.once('close', resolve));
    let serverLog = '';
    server.stdout.on('data', chunk => { serverLog += chunk; });
    server.stderr.on('data', chunk => { serverLog += chunk; });
    for (let i = 0; i < 100; i++) {
      const listening = /InkStack running on port (\d+)/.exec(serverLog)?.[1];
      if (listening) return Number(listening);
      if (startError) throw startError;
      if (server.exitCode !== null || server.signalCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail('Inkstack did not start: ' + serverLog);
  }

  const port = await startServer();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:' + port });
  // Exercise the hardware UI on browsers without AbortSignal.any.
  await context.addInitScript(() => Object.defineProperty(AbortSignal, 'any', { value: undefined }));
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const request = csrfRequests(context.request);
  const password = randomBytes(18).toString('hex');
  assert.equal((await request.get('/api/fonts/Bitter/file')).status(), 401);

  const uiFontResponses = [];
  page.on('response', response => {
    if (response.request().resourceType() === 'font') uiFontResponses.push(response);
  });
  await page.goto('/');
  await page.getByLabel('Username').fill('test-admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm Password').fill(password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await page.getByRole('button', { name: 'Sign In' }).waitFor();
  await page.getByLabel('Username').fill('test-admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/devices');
  const signedInCookie = async () => (await context.cookies()).find(cookie => cookie.name === 'inkstack.rebuild.sid')?.value;
  const originalSession = await signedInCookie();
  const beforeLogin = await context.request.get('/auth/csrf-token');
  assert.equal(beforeLogin.headers()['cache-control'], 'no-store');
  const { token: oldToken } = await beforeLogin.json();
  const credentials = { username: 'test-admin', password };
  const unverifiedLogin = await context.request.post('/auth/login', { data: credentials });
  assert.equal(unverifiedLogin.status(), 403);
  const repeatLogin = await request.post('/auth/login', { data: credentials });
  assert(repeatLogin.ok());
  const refreshedSession = await signedInCookie();
  assert(originalSession && refreshedSession && refreshedSession !== originalSession);
  const unverifiedPasswordChange = await context.request.post('/auth/change-password', {
    data: { currentPassword: password, newPassword: 'unused-fixture-password' },
  });
  assert.equal(unverifiedPasswordChange.status(), 403);
  const staleToken = await context.request.post('/api/devices', {
    data: { name: 'Old token fixture' },
    headers: { 'X-CSRF-Token': oldToken },
  });
  assert.equal(staleToken.status(), 403);
  for (const [data, status] of [['{', 400], [JSON.stringify('x'.repeat(110_000)), 413]]) {
    const response = await context.request.post('/api/devices', { data, headers: { 'Content-Type': 'application/json' } });
    assert.equal(response.status(), status);
  }
  const rejectedWrite = await request.post('/api/devices', {
    data: { name: 'Untrusted request' },
    headers: { Origin: 'https://different-origin.invalid' },
  });
  assert.equal(rejectedWrite.status(), 403);
  const policy = (await request.get('/login')).headers()['content-security-policy'];
  assert.match(policy, /(?:^|;)\s*script-src 'self'(?:;|$)/);
  const uiFontFamilies = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family);
  });
  assert(uiFontFamilies.includes('Inter'));
  assert(uiFontFamilies.includes('Manrope'));
  assert(uiFontResponses.length > 0);
  assert(uiFontResponses.every(response => response.ok() && new URL(response.url()).origin === new URL(page.url()).origin));
  const mainNavigation = page.getByRole('navigation', { name: 'Main navigation' });
  assert.equal(await mainNavigation.getByRole('link', { name: 'Dashboard' }).count(), 0);

  await page.route('**/auth/setup-status', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.reload();
  const retry = page.getByRole('button', { name: 'Retry' });
  await retry.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sign In' }).count(), 0);
  await page.route('**/auth/me', route => route.abort('failed'), { times: 1 });
  await retry.click();
  await retry.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sign In' }).count(), 0);
  await retry.click();
  await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor();

  await stopServer();
  assert.equal(await startServer(port), port);
  assert.equal((await (await request.get('/auth/me')).json()).user.username, 'test-admin');
  await page.reload();
  await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor();
  const publicSettings = await (await request.get('/api/settings')).json();
  assert.equal(Object.hasOwn(publicSettings, 'auth.sessionSigningKey'), false);
  const accountButton = page.getByRole('button', { name: 'test-admin', exact: true });
  const passwordDialog = page.getByRole('dialog', { name: 'Change Password' });
  const landingUrl = page.url();
  await accountButton.click();
  await page.getByRole('menuitem', { name: 'Change Password' }).click();
  await passwordDialog.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'currentPassword');
  assert.equal(page.url(), landingUrl);
  await passwordDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await passwordDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await accountButton.elementHandle());

  const accountViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 540 });
  const navigationButton = page.getByRole('button', { name: 'Open navigation' });
  await navigationButton.click();
  const drawer = page.getByRole('dialog', { name: 'Navigation' });
  await drawer.getByRole('button', { name: 'test-admin', exact: true }).click();
  await drawer.getByRole('menuitem', { name: 'Change Password' }).click();
  await drawer.waitFor({ state: 'hidden' });
  await passwordDialog.waitFor();
  const otherContext = await browser.newContext({ baseURL: 'http://127.0.0.1:' + port });
  const otherRequest = csrfRequests(otherContext.request);
  assert((await otherRequest.post('/auth/login', { data: credentials })).ok());
  assert((await otherRequest.get('/api/settings')).ok());
  const sessionBeforeChange = await signedInCookie();
  const nextPassword = randomBytes(18).toString('hex');
  await passwordDialog.getByLabel('Current Password').fill(password);
  await passwordDialog.getByLabel('New Password', { exact: true }).fill(nextPassword);
  await passwordDialog.getByLabel('Confirm New Password').fill(nextPassword);
  await passwordDialog.getByRole('button', { name: 'Change Password' }).click();
  await passwordDialog.getByRole('status').getByText('Password changed successfully').waitFor();
  assert.notEqual(await signedInCookie(), sessionBeforeChange);
  assert((await request.get('/api/settings')).ok());
  assert.equal((await otherRequest.get('/auth/me')).status(), 401);
  assert.equal((await otherRequest.get('/api/settings')).status(), 401);
  await otherContext.close();
  assert.equal(page.url(), landingUrl);
  await page.keyboard.press('Escape');
  await passwordDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await navigationButton.elementHandle());
  await page.setViewportSize(accountViewport);

  await page.getByRole('button', { name: 'Add your first device' }).click();
  const deviceDialog = page.getByRole('dialog', { name: 'Add device' });
  await deviceDialog.getByLabel('Device name').fill('Test Display');
  await deviceDialog.getByRole('button', { name: 'Create device' }).click();
  await deviceDialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Test Display' }).waitFor();
  assert.equal(new URL(page.url()).searchParams.has('add'), false);
  const addDevice = page.getByRole('button', { name: 'Add device', exact: true });
  await addDevice.click();
  await deviceDialog.getByLabel('Device name').fill('Discard this name');
  await deviceDialog.getByRole('button', { name: 'Cancel' }).click();
  await deviceDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await addDevice.elementHandle());
  assert.equal(await page.getByRole('heading', { name: 'Discard this name' }).count(), 0);

  async function save(method, url, data) {
    const response = await request.fetch(url, { method, data });
    assert(response.ok(), await response.text());
    return response.json();
  }

  const device = (await (await request.get('/api/devices')).json()).find(item => item.name === 'Test Display');
  assert(device);
  await page.route('**/api/plugins/providers', route => route.fulfill({ status: 503, json: { error: 'Providers temporarily unavailable' } }), { times: 1 });
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Sources' }).click();
  await page.getByRole('alert').filter({ hasText: 'Providers temporarily unavailable' }).waitFor();
  assert.equal(await page.getByText('No sources configured yet').count(), 0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('No sources configured yet').waitFor();
  const addSource = page.getByRole('button', { name: 'Add Source', exact: true });
  const addDialog = page.getByRole('dialog', { name: 'Add Source' });
  await addSource.click();
  await addDialog.getByLabel('Source Name').fill('Discard this source');
  await addDialog.getByRole('button', { name: 'Cancel' }).click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.id === 'add-source');
  await page.getByRole('button', { name: 'Add First Source' }).click();
  assert.equal(await addDialog.getByLabel('Source Name').inputValue(), '');
  await addDialog.getByLabel('Source Name').fill('System clock');
  await addDialog.getByLabel('Provider Type').selectOption('system_time');
  await addDialog.getByRole('button', { name: 'Create Source' }).click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'System clock', exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'add-source');
  const clockSource = (await (await request.get('/api/sources')).json()).find(item => item.name === 'System clock');
  assert.equal(clockSource.providerId, 'system_time');
  const source = await save('POST', '/api/sources', {
    name: 'Test Calendar', providerId: 'ical_url', category: 'calendar',
    config: { url: 'http://127.0.0.1:' + calendar.address().port + '/calendar.ics' },
  });
  await page.goto('/devices/' + device.id);
  async function assertDeviceTabLayout(tabName, title) {
    const tab = page.getByRole('tabpanel', { name: tabName });
    const header = tab.locator(':scope > div > header');
    const panel = tab.locator(':scope > div > .bg-card');
    await header.getByRole('heading', { name: title, level: 2, exact: true }).waitFor();
    const headerBounds = await header.boundingBox();
    const panelBounds = await panel.boundingBox();
    assert(headerBounds && panelBounds);
    assert(headerBounds.y + headerBounds.height < panelBounds.y);
    assert.equal(headerBounds.x, panelBounds.x);
    return { header, panel };
  }

  const emptyScreensTab = await assertDeviceTabLayout('Screens', 'Screens');
  await emptyScreensTab.panel.getByText('Add a screen to choose what this device will display.').waitFor();
  assert(await emptyScreensTab.header.getByRole('button', { name: 'Add screen' }).isVisible());
  const addScreen = page.getByRole('button', { name: 'Add screen', exact: true });
  const addScreenDialog = page.getByRole('dialog', { name: 'Add screen' });
  await addScreen.click();
  await addScreenDialog.getByLabel('Screen name').fill('Discard this name');
  await addScreenDialog.getByRole('button', { name: 'Cancel' }).click();
  await addScreenDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await addScreen.elementHandle());

  await addScreen.click();
  assert.equal(await addScreenDialog.getByLabel('Screen name').inputValue(), '');
  assert.equal(await addScreenDialog.getByLabel('Width (px)').inputValue(), '800');
  assert.equal(await addScreenDialog.getByLabel('Height (px)').inputValue(), '480');
  await addScreenDialog.getByLabel('Screen name').fill('Agenda');
  await addScreenDialog.getByLabel('Template', { exact: true }).selectOption('calendar');
  await addScreenDialog.getByRole('button', { name: 'Create screen' }).click();
  await addScreenDialog.waitFor({ state: 'hidden' });
  const newScreenEditor = page.getByRole('dialog', { name: 'Edit screen: Agenda' });
  await newScreenEditor.waitFor();
  await page.keyboard.press('Escape');
  await newScreenEditor.waitFor({ state: 'hidden' });
  const screen = (await (await request.get('/api/devices/' + device.id + '/screens')).json()).find(item => item.name === 'Agenda');

  const imageUrl = '/images/' + screen.publicToken + '.png';
  const previewScreen = page.getByRole('button', { name: 'Preview Agenda' });
  const screenDialog = page.getByRole('dialog', { name: 'Preview: Agenda' });
  const imageLink = screenDialog.getByRole('link', { name: /\/images\/.+\.png$/ });
  await previewScreen.click();
  await screenDialog.getByText('No image generated yet.').waitFor();
  assert.equal(await screenDialog.getByText('Anyone with this link can open the latest generated PNG.').count(), 0);
  assert.equal(await imageLink.getAttribute('href'), imageUrl);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await screenDialog.getByRole('button', { name: 'Copy', exact: true }).click();
  await screenDialog.getByRole('button', { name: 'Copied', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), new URL(imageUrl, page.url()).href);
  await page.keyboard.press('Escape');
  await screenDialog.waitFor({ state: 'hidden' });
  const agendaCard = page.locator('#screen-' + screen.id);
  const agendaTitle = agendaCard.getByRole('heading', { name: 'Agenda' });
  const editScreen = agendaTitle.getByRole('button', { name: 'Agenda' });
  const generateButton = page.getByRole('button', { name: 'Generate screen: Agenda' });
  const deleteButton = page.getByRole('button', { name: 'Delete screen: Agenda' });
  const screenActions = agendaCard.getByRole('button', { name: /^(Generate|Edit|Delete) screen:/ });
  assert.deepEqual(await screenActions.allTextContents().then(items => items.map(item => item.trim())), ['Generate', 'Delete']);
  const titleBounds = await agendaTitle.boundingBox();
  const buttonBounds = await generateButton.boundingBox();
  assert(titleBounds && buttonBounds && buttonBounds.x >= titleBounds.x + titleBounds.width);
  assert(buttonBounds.y < titleBounds.y + titleBounds.height);
  const screenDeleteDialog = page.getByRole('alertdialog', { name: 'Delete screen' });
  await deleteButton.click();
  const cancelDelete = screenDeleteDialog.getByRole('button', { name: 'Cancel' });
  await page.waitForFunction(button => document.activeElement === button, await cancelDelete.elementHandle());
  await page.keyboard.press('Escape');
  await screenDeleteDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await deleteButton.elementHandle());

  async function generateScreen() {
    await generateButton.click();
  }

  await editScreen.press('Enter');
  await page.getByLabel(source.name, { exact: true }).check();
  const viewMode = newScreenEditor.getByLabel('View Mode');
  assert.equal(await viewMode.inputValue(), 'day_7');
  assert.deepEqual(await viewMode.locator('option').allTextContents(), ['5 days', '7 days', '14 days', '35 days', 'Month']);
  await viewMode.selectOption('day_14');
  assert.equal(await viewMode.inputValue(), 'day_14');
  await viewMode.selectOption('day_7');
  const calendarEvents = newScreenEditor.locator('summary').filter({ hasText: 'Events' });
  const eventTimeFormat = newScreenEditor.getByLabel('Time Format');
  await eventTimeFormat.waitFor({ state: 'hidden' });
  await calendarEvents.click();
  await eventTimeFormat.selectOption('h12');
  const showEventTimes = newScreenEditor.getByLabel('Show Event Times');
  await showEventTimes.uncheck();
  await eventTimeFormat.waitFor({ state: 'hidden' });
  await showEventTimes.check();
  assert.equal(await eventTimeFormat.inputValue(), 'h12');
  await eventTimeFormat.selectOption('h24');
  const eventTextSize = newScreenEditor.getByLabel('Event text size');
  assert.equal(await eventTextSize.inputValue(), 'standard');
  await eventTextSize.selectOption('larger');
  await newScreenEditor.locator('summary').filter({ hasText: 'Calendar layout' }).click();
  const feedColours = newScreenEditor.getByRole('switch', { name: 'Show calendar feed colours' });
  assert(await feedColours.isChecked());
  await feedColours.uncheck();
  await page.getByRole('button', { name: 'Save screen' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const calendarSettings = (await (await request.get('/api/screens/' + screen.id)).json()).templateSettings;
  assert.equal(calendarSettings.showFeedColours, false);
  assert.equal(calendarSettings.eventTextSize, 'larger');
  let releaseGeneration;
  const generationGate = new Promise(resolve => { releaseGeneration = resolve; });
  await page.route('**/api/generate/screen/' + screen.id, async route => {
    await generationGate;
    await route.continue();
  }, { times: 1 });
  try {
    await generateScreen();
    const busyGenerate = page.getByRole('button', { name: 'Generating screen: Agenda' });
    await busyGenerate.getByText('Generating…').waitFor();
    assert(await busyGenerate.isDisabled());
  } finally {
    releaseGeneration();
  }
  await page.getByText('Generated “Agenda”.', { exact: true }).waitFor();

  await page.waitForFunction(() => {
    const preview = document.querySelector('img[alt="Latest generated image for Agenda"]');
    return preview?.complete && preview.naturalWidth === 800 && preview.naturalHeight === 480;
  });
  const agendaPreview = page.getByRole('img', { name: 'Latest generated image for Agenda' });
  async function checkPreviewRefresh(generate, message) {
    await agendaPreview.waitFor();
    const previous = await agendaPreview.getAttribute('src');
    await generate();
    await page.getByText(message, { exact: true }).waitFor();
    assert.notEqual(await agendaPreview.getAttribute('src'), previous);
    await agendaPreview.evaluate(image => image.decode());
  }

  await checkPreviewRefresh(() => page.getByRole('button', { name: 'Generate all screens' }).click(), 'Screen images generated.');
  const secondScreen = await save('POST', '/api/devices/' + device.id + '/screens', {
    name: 'Info', width: 400, height: 240, templateId: 'hub', flipOutput: true, flipPreview: false,
  });
  const thirdScreen = await save('POST', '/api/devices/' + device.id + '/screens', {
    name: 'Weather', width: 400, height: 240, templateId: 'hub',
  });
  await page.reload();
  const screensTab = await assertDeviceTabLayout('Screens', 'Screens');
  assert(await screensTab.header.getByRole('button', { name: 'Generate all screens' }).isVisible());
  for (const listed of [screen, secondScreen, thirdScreen]) {
    await screensTab.panel.locator('#screen-' + listed.id + '.bg-card').waitFor();
  }
  const secondDevice = await save('POST', '/api/devices', { name: 'Office display' });
  await save('POST', '/api/devices/' + secondDevice.id + '/screens', {
    name: 'Office clock', width: 400, height: 240, templateId: 'hub',
  });
  await mainNavigation.getByRole('link', { name: 'Devices', exact: true }).click();
  const displayGroup = page.getByRole('region', { name: 'Test Display', exact: true });
  const officeGroup = page.getByRole('region', { name: 'Office display', exact: true });
  await displayGroup.getByRole('button', { name: 'Preview Agenda' }).waitFor();
  await displayGroup.getByRole('button', { name: 'Preview Info' }).waitFor();
  await officeGroup.getByRole('button', { name: 'Preview Office clock' }).waitFor();
  assert.equal(await displayGroup.getByRole('button', { name: 'Preview Office clock' }).count(), 0);
  const carousel = displayGroup.getByRole('list', { name: 'Screen previews' });
  const previewWeather = carousel.getByRole('button', { name: 'Preview Weather' });
  const trackBounds = await carousel.boundingBox();
  const weatherBounds = await previewWeather.boundingBox();
  assert(weatherBounds.x < trackBounds.x + trackBounds.width);
  assert(weatherBounds.x + weatherBounds.width > trackBounds.x + trackBounds.width);
  const nextScreens = displayGroup.getByRole('button', { name: 'Next screens' });
  const previousScreens = displayGroup.getByRole('button', { name: 'Previous screens' });
  await nextScreens.click();
  await page.waitForFunction(list => list.scrollLeft > 0, await carousel.elementHandle());
  await page.waitForFunction(button => button.getAttribute('aria-disabled') === 'true' && document.activeElement === button,
    await nextScreens.elementHandle());
  await previousScreens.click();
  await page.waitForFunction(list => list.scrollLeft === 0, await carousel.elementHandle());
  assert.equal(await displayGroup.getByRole('link', { name: 'Test Display', exact: true }).getAttribute('href'), '/devices/' + device.id);
  await displayGroup.getByRole('button', { name: 'Preview Agenda' }).click();
  await screenDialog.getByRole('img', { name: 'Latest generated PNG for Agenda' }).evaluate(image => image.decode());
  assert.equal(new URL(page.url()).pathname, '/devices');
  await screenDialog.getByRole('button', { name: 'Close preview' }).click();
  await screenDialog.waitFor({ state: 'hidden' });
  await checkPreviewRefresh(() => page.getByRole('button', { name: 'Generate all', exact: true }).click(), 'Screen images generated.');
  const rotatedPreview = displayGroup.getByRole('img', { name: 'Latest generated image for Info' });
  await rotatedPreview.waitFor();
  assert.equal(await rotatedPreview.evaluate(image => image.style.transform), 'rotate(180deg)');
  await displayGroup.getByRole('button', { name: 'Preview Info' }).click();
  const infoDialog = page.getByRole('dialog', { name: 'Preview: Info' });
  const enlargedInfo = infoDialog.getByRole('img', { name: 'Latest generated PNG for Info' });
  assert.equal(await enlargedInfo.evaluate(image => getComputedStyle(image).rotate), '180deg');
  await infoDialog.getByRole('button', { name: 'Close preview' }).click();
  await infoDialog.waitFor({ state: 'hidden' });
  await officeGroup.getByRole('img', { name: 'Latest generated image for Office clock' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Needs attention' }).count(), 0);
  await checkPreviewRefresh(async () => {
    await displayGroup.getByRole('button', { name: 'Generate screens for Test Display' }).click();
  }, 'Generated screen images for “Test Display”.');

  await save('DELETE', '/api/screens/' + secondScreen.id, {});
  await save('DELETE', '/api/screens/' + thirdScreen.id, {});

  const response = await request.get(imageUrl);
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /image\/png/);
  const png = await response.body();
  let publishedPng = png;
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 800);
  assert.equal(png.readUInt32BE(20), 480);

  assert.equal(await displayGroup.getByRole('link', { name: 'Edit device: Test Display' }).count(), 0);
  await displayGroup.getByRole('link', { name: 'Test Display', exact: true }).click();
  await page.waitForURL('**/devices/' + device.id);
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Device name').waitFor();
  const defaultFontPicker = page.getByRole('combobox', { name: 'Default font' });
  await defaultFontPicker.getByText('System Sans', { exact: true }).waitFor();
  await defaultFontPicker.click();
  const bundledFonts = ['Atkinson Hyperlegible Next', 'Barlow Condensed', 'Bitter'];
  for (const name of ['System Sans', ...bundledFonts, 'Monospace', 'Fixture Mono']) {
    const option = page.getByRole('option', { name, exact: true });
    const preview = option.getByText('08:30 · Optician appointment', { exact: true });
    await preview.waitFor();
    const family = await preview.evaluate(element => getComputedStyle(element).fontFamily);
    if (name === 'System Sans' || name === 'Monospace') {
      assert.equal(family, name === 'System Sans' ? 'sans-serif' : 'monospace');
    } else {
      assert(await preview.evaluate(element => {
        const family = getComputedStyle(element).fontFamily.replace(/^["']|["']$/g, '');
        return [...document.fonts].some(font => font.family === family && font.status === 'loaded');
      }));
    }
  }
  for (const retired of ['Source Sans 3', 'Inter', 'Serif']) {
    assert.equal(await page.getByRole('option', { name: retired, exact: true }).count(), 0);
  }
  assert.equal((await request.get('/api/fonts/Source%20Sans%203/file')).status(), 404);
  assert.equal((await request.get('/api/fonts/..%2F..%2Fpackage.json/file')).status(), 404);
  const bitter = await request.get('/api/fonts/Bitter/file');
  assert(bitter.ok());
  assert.match(bitter.headers()['ratelimit-policy'], /^120;w=60$/);
  assert.deepEqual(await bitter.body(), await readFile('fonts/Bitter.ttf'));
  const hiddenFont = await request.get('/api/fonts/.Fixture%20Mono/file');
  assert(hiddenFont.ok());
  assert.deepEqual(await hiddenFont.body(), await readFile(path.join(fonts, '.Fixture Mono.ttf')));
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Sources' }).click();
  const editSource = page.getByRole('heading', { name: 'System clock', exact: true }).getByRole('button');
  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 540 });
  await editSource.press('Enter');
  const sourceDialog = page.getByRole('dialog', { name: 'Edit source: System clock' });
  const sourceName = sourceDialog.getByLabel('Source Name');
  await sourceName.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'editSourceName');
  assert(await sourceDialog.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= window.innerWidth && bounds.bottom <= window.innerHeight;
  }));
  await sourceName.fill('Unsaved name');
  await page.keyboard.press('Escape');
  await sourceDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(id => document.activeElement?.id === id, 'edit-source-' + clockSource.id);
  await page.setViewportSize(desktopViewport);
  await editSource.click();
  assert.equal(await sourceName.inputValue(), clockSource.name);
  await sourceName.fill('Kitchen clock');
  await sourceDialog.getByRole('button', { name: 'Save source' }).click();
  await sourceDialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Kitchen clock', exact: true }).waitFor();
  assert.equal((await (await request.get('/api/sources/' + clockSource.id)).json()).name, 'Kitchen clock');

  const calendarCard = page.getByRole('region', { name: 'Test Calendar' });
  const calendarTitle = calendarCard.getByRole('button', { name: 'Test Calendar', exact: true });
  const automaticSwatch = calendarCard.getByRole('img', { name: /Calendar feed colour: (Red|Blue|Green) \(automatic\)/ });
  const initialSwatchLabel = await automaticSwatch.getAttribute('aria-label');
  const swatchColour = swatch => swatch.evaluate(item => getComputedStyle(item).backgroundColor);
  const automaticBackground = await swatchColour(automaticSwatch);
  assert.match(automaticBackground, /^rgb\((255, 0, 0|0, 0, 255|0, 255, 0)\)$/);

  await calendarTitle.click();
  const calendarEditor = page.getByRole('dialog', { name: 'Edit source: Test Calendar' });
  const calendarColour = calendarEditor.getByRole('group', { name: 'Calendar feed colour' });
  const automaticOption = calendarColour.getByRole('radio', { name: 'Automatic' });
  const orangeOption = calendarColour.getByRole('radio', { name: 'Orange' });
  assert.equal(await calendarColour.getByRole('radio').count(), 9);
  assert(await automaticOption.isChecked());
  await automaticOption.press('ArrowRight');
  assert(await calendarColour.getByRole('radio', { name: 'Red' }).isChecked());
  await calendarColour.getByText('Orange', { exact: true }).click();
  assert(await orangeOption.isChecked());
  await calendarEditor.getByRole('button', { name: 'Save source' }).click();
  await calendarEditor.waitFor({ state: 'hidden' });
  assert.equal(await swatchColour(calendarCard.getByRole('img', { name: 'Calendar feed colour: Orange' })), 'rgb(255, 128, 0)');
  assert.equal((await (await request.get('/api/sources/' + source.id)).json()).calendarColour, 'orange');
  assert.equal((await request.put('/api/sources/' + clockSource.id, { data: { calendarColour: 'red' } })).status(), 400);
  const clockCard = page.getByRole('region', { name: 'Kitchen clock' });
  const actions = calendarCard.getByRole('group', { name: 'Actions for Test Calendar' });
  assert.deepEqual((await actions.getByRole('button').allTextContents()).map(label => label.trim()), ['Used by', 'Disable', 'Delete']);
  for (const [width, columns] of [[700, 1], [1024, 2], [1280, 3], [1440, 4]]) {
    await page.setViewportSize({ width, height: desktopViewport.height });
    const tracks = await calendarCard.evaluate(card => getComputedStyle(card.parentElement).gridTemplateColumns);
    assert.equal(tracks.split(' ').length, columns, `source columns at ${width}px`);
  }
  await page.setViewportSize(desktopViewport);
  const desktopCalendarBounds = await calendarCard.boundingBox();
  const desktopClockBounds = await clockCard.boundingBox();
  assert.equal(desktopCalendarBounds.y, desktopClockBounds.y);
  assert(desktopClockBounds.x > desktopCalendarBounds.x);
  const disableSource = calendarCard.getByRole('button', { name: 'Disable source: Test Calendar' });
  const enableSource = calendarCard.getByRole('button', { name: 'Enable source: Test Calendar' });
  await calendarTitle.click();
  await page.route('**/api/plugins/providers', route => route.fulfill({ status: 503, json: { error: 'Could not refresh providers' } }), { times: 1 });
  await calendarEditor.getByRole('button', { name: 'Save source' }).click();
  await calendarEditor.waitFor({ state: 'hidden' });
  const retrySources = page.getByRole('button', { name: 'Try again' });
  await retrySources.waitFor();
  const toggle = Promise.withResolvers();
  await page.route('**/api/sources/' + source.id, async route => {
    await toggle.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await disableSource.click();
    assert(await retrySources.isDisabled());
  } finally {
    toggle.resolve();
  }
  await enableSource.waitFor();
  await retrySources.click();
  await enableSource.waitFor();
  assert.equal((await (await request.get('/api/sources/' + source.id)).json()).enabled, false);
  await enableSource.click();
  await disableSource.waitFor();
  const reenabledSource = await (await request.get('/api/sources/' + source.id)).json();
  assert.equal(reenabledSource.enabled, true);
  assert.equal(reenabledSource.calendarColour, 'orange');
  await calendarTitle.click();
  assert(await orangeOption.isChecked());
  await calendarColour.getByText('Automatic', { exact: true }).click();
  await calendarEditor.getByRole('button', { name: 'Save source' }).click();
  await calendarEditor.waitFor({ state: 'hidden' });
  assert.equal(await automaticSwatch.getAttribute('aria-label'), initialSwatchLabel);
  assert.equal(await swatchColour(automaticSwatch), automaticBackground);
  assert.equal((await (await request.get('/api/sources/' + source.id)).json()).calendarColour, null);

  const secondAgenda = await save('POST', '/api/devices/' + secondDevice.id + '/screens', {
    name: 'Office agenda', width: 400, height: 240, templateId: 'calendar',
  });
  await save('PUT', '/api/screens/' + secondAgenda.id + '/sources', {
    links: [{ slotId: 'calendars', sourceId: source.id, position: 0 }],
  });
  await page.reload();

  const deleteSource = calendarCard.getByRole('button', { name: 'Delete source: Test Calendar' });
  await deleteSource.click();
  const sourceDeleteDialog = page.getByRole('alertdialog', { name: 'Delete source' });
  await sourceDeleteDialog.getByText(/remove it from 2 screens/).waitFor();
  await sourceDeleteDialog.getByRole('button', { name: 'Cancel' }).click();
  await sourceDeleteDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await deleteSource.elementHandle());

  await page.setViewportSize({ width: 320, height: 540 });
  const usedBy = calendarCard.getByRole('button', { name: 'Used by: Test Calendar' });
  await usedBy.waitFor();
  assert.equal(await page.getByRole('link', { name: 'Agenda', exact: true }).count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert((await usedBy.boundingBox()).height >= 44);
  assert((await calendarCard.getByRole('heading').boundingBox()).x > (await actions.boundingBox()).x);
  assert((await clockCard.boundingBox()).y > (await calendarCard.boundingBox()).y);
  await usedBy.click();
  const usageDialog = page.getByRole('dialog', { name: 'Used by · Test Calendar' });
  await usageDialog.getByText('2 screens across 2 devices').waitFor();
  await usageDialog.getByRole('heading', { name: 'Office display' }).waitFor();
  await usageDialog.getByRole('heading', { name: 'Test Display' }).waitFor();
  assert.equal(await usageDialog.getByRole('link', { name: 'Office agenda' }).getAttribute('href'),
    '/devices/' + secondDevice.id + '#screen-' + secondAgenda.id);
  await page.keyboard.press('Escape');
  await usageDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await usedBy.elementHandle());
  await page.setViewportSize(desktopViewport);
  await usedBy.click();
  await usageDialog.getByRole('link', { name: 'Agenda', exact: true }).click();
  await page.waitForURL('**/devices/' + device.id + '#screen-' + screen.id);
  await save('DELETE', '/api/devices/' + secondDevice.id, {});
  assert.match(page.url(), /#screen-/);
  await page.getByRole('heading', { name: 'Agenda', exact: true }).waitFor();
  const previewPath = '/api/screens/' + screen.id + '/preview.png';
  assert.equal((await fetch('http://127.0.0.1:' + port + previewPath)).status, 401);
  assert.deepEqual(await (await request.get(previewPath)).body(), png);

  await t.test('custom hardware only serves the selected version of a built, enabled profile', async () => {
    const { loadCustomProfiles, customBuildPath, firmwareFiles } = await import('../dist/hardware/customProfiles.js');
    const root = path.join(config, 'hardware');
    const profilePath = path.join(root, 'fixture');
    await mkdir(profilePath, { recursive: true });
    const manifest = {
      version: 1, board: { id: 'fixture-s3', name: 'Fixture ESP32-S3', target: 'esp32-s3', psram: 'opi' },
      screen: { id: 'fixture-panel', name: 'Fixture panel', width: 800, height: 480, connector: 'SPI' },
      driver: 'source', pins: { RESET: 8 },
    };
    await writeFile(path.join(profilePath, 'profile.json'), JSON.stringify(manifest));
    const driverPath = path.join(profilePath, 'driver.cpp');
    await writeFile(driverPath, '// fixture driver version one');
    const [profile] = loadCustomProfiles(root);
    const boardPath = '/api/hardware/boards';
    const filePath = '/api/hardware/firmware/fixture-s3/fixture-panel/application.bin';
    const boards = async () => (await request.get(boardPath)).json();
    assert(!(await boards()).some(board => board.id === 'fixture-s3'));
    await save('PUT', '/api/settings', { allowCustomHardware: true });
    assert(!(await boards()).some(board => board.id === 'fixture-s3'));
    const cache = customBuildPath(root, profile);
    await mkdir(cache, { recursive: true });
    const binary = Buffer.from([0xe9, 5, 2]);
    for (const file of firmwareFiles) await writeFile(path.join(cache, file.name), binary);
    const legacyCache = path.join(config, 'hardware-builds', profile.name, profile.version);
    await mkdir(legacyCache, { recursive: true });
    const legacyBinary = Buffer.from([0xe9, 4, 1]);
    for (const file of firmwareFiles) await writeFile(path.join(legacyCache, file.name), legacyBinary);
    const exposed = (await boards()).find(board => board.id === 'fixture-s3').screens[0];
    assert.equal(exposed.flash.version, profile.version);
    assert.equal((await request.get(filePath)).status(), 404);
    assert.deepEqual(await (await request.get(filePath + '?version=' + profile.version)).body(), binary);
    await rm(cache, { recursive: true });
    assert.deepEqual(await (await request.get(filePath + '?version=' + profile.version)).body(), legacyBinary);
    const customDevice = await save('POST', '/api/devices', { name: 'Custom hardware test' });
    const hardwarePath = '/api/hardware/devices/' + customDevice.id;
    const { credential } = await save('POST', hardwarePath + '/credential', {
      boardId: 'fixture-s3', screenId: 'fixture-panel',
    });
    await writeFile(driverPath, '// fixture driver version two');
    assert.equal((await request.get(filePath + '?version=' + profile.version)).status(), 404);

    const { driver, ...prebuiltManifest } = manifest;
    await writeFile(path.join(profilePath, 'profile.json'), JSON.stringify(prebuiltManifest));
    await rm(driverPath);
    const prebuiltPath = path.join(profilePath, 'firmware');
    for (const file of firmwareFiles) await writeFile(path.join(prebuiltPath, file.name), binary);
    const prebuilt = (await boards()).find(board => board.id === 'fixture-s3').screens[0];
    const prebuiltUrl = filePath + '?version=' + prebuilt.flash.version;
    assert.deepEqual(await (await request.get(prebuiltUrl)).body(), binary);
    await writeFile(path.join(prebuiltPath, 'application.bin'), legacyBinary);
    assert.equal((await request.get(prebuiltUrl)).status(), 404);

    await save('PUT', '/api/settings', { allowCustomHardware: false });
    const checkIn = await request.post('/api/firmware/v1/check-in', {
      headers: { Authorization: 'Bearer ' + credential },
      data: { boardId: 'fixture-s3', firmwareVersion: '0.4.0-sleep' },
    });
    assert.equal(checkIn.status(), 200);
    assert.deepEqual((await checkIn.json()).outputs, [{ id: 'display', screen: null }]);
    assert.equal((await request.put(hardwarePath + '/assignment', { data: { outputId: 'display', screenId: null } })).status(), 200);
    assert.equal((await request.post(hardwarePath + '/credential', {
      data: { boardId: 'fixture-s3', screenId: 'fixture-panel' },
    })).status(), 400);
    await save('DELETE', '/api/devices/' + customDevice.id, {});
  });

  await t.test('bundled FireBeetle works with custom hardware disabled and reports two outputs', async () => {
    const { firmwareFiles } = await import('../dist/hardware/customProfiles.js');
    const profileName = 'firebeetle-dual-spectra6';
    const root = path.join(app, 'bundled-hardware');
    const profilePath = path.join(root, profileName);
    await mkdir(profilePath, { recursive: true });
    await copyFile(new URL('../firmware/profiles/' + profileName + '/profile.json', import.meta.url), path.join(profilePath, 'profile.json'));
    await page.getByRole('tab', { name: 'Hardware' }).click();
    const flash = page.getByRole('button', { name: 'Flash', exact: true });
    await page.waitForFunction(button => !button.disabled, await flash.elementHandle());
    const cache = path.join(profilePath, 'firmware');
    await mkdir(cache, { recursive: true });
    for (const file of firmwareFiles) await writeFile(path.join(cache, file.name), Buffer.from([0xe9]));
    const loadBoards = async () => (await request.get('/api/hardware/boards')).json();
    const board = (await loadBoards()).find(entry => entry.id === 'firebeetle-esp32-e');
    const panel = board.screens[0];
    assert.equal(panel.flash.chip, 'ESP32');
    assert.equal(panel.flash.files.find(file => file.name === 'bootloader.bin').address, 0x1000);
    assert.deepEqual(panel.wiring.find(row => row.signal === 'SCK'), { signal: 'SCK', display1: 18, display2: 19 });

    const firmwareUrl = '/api/hardware/firmware/' + board.id + '/' + panel.id + '/application.bin?version=' + panel.flash.version;
    assert.deepEqual(await (await request.get(firmwareUrl)).body(), Buffer.from([0xe9]));

    const customRoot = path.join(config, 'hardware');
    const customPackage = path.join(customRoot, profileName);
    await mkdir(customPackage, { recursive: true });
    await copyFile(path.join(profilePath, 'profile.json'), path.join(customPackage, 'profile.json'));
    const customBuild = path.join(customPackage, 'firmware');
    await mkdir(customBuild, { recursive: true });
    for (const file of firmwareFiles) await writeFile(path.join(customBuild, file.name), Buffer.from([0xe9, 0x55]));
    await save('PUT', '/api/settings', { allowCustomHardware: true });
    assert.equal((await loadBoards()).find(entry => entry.id === board.id).screens.length, 1);
    assert.deepEqual(await (await request.get(firmwareUrl)).body(), Buffer.from([0xe9]));
    await save('PUT', '/api/settings', { allowCustomHardware: false });

    await flash.click();
    const wizard = page.getByRole('dialog', { name: 'Flash & Pair' });
    await wizard.getByRole('combobox', { name: 'Board', exact: true }).selectOption(board.id);
    assert.equal(await wizard.getByRole('combobox', { name: 'Physical panel' }).inputValue(), panel.id);
    await wizard.getByRole('table', { name: 'FireBeetle signal wiring' }).getByText('GPIO 18 (SCK)', { exact: true }).waitFor();
    await wizard.getByRole('button', { name: 'Close', exact: true }).click();

    const device = await save('POST', '/api/devices', { name: 'FireBeetle fixture' });
    const hardwarePath = '/api/hardware/devices/' + device.id;
    const screens = [];
    for (const name of ['First panel', 'Second panel']) {
      screens.push(await save('POST', '/api/devices/' + device.id + '/screens', {
        name, templateId: 'calendar', width: 800, height: 480,
      }));
    }
    const { credential } = await save('POST', hardwarePath + '/credential', { boardId: board.id, screenId: panel.id });
    const ids = ['display-1', 'display-2'];
    for (const [index, outputId] of ids.entries()) {
      await save('PUT', hardwarePath + '/assignment', { outputId, screenId: screens[index].id });
    }
    const checkIn = await request.post('/api/firmware/v1/check-in', {
      headers: { Authorization: 'Bearer ' + credential },
      data: {
        boardId: board.id, firmwareVersion: '0.7.2-firebeetle-battery', hostname: 'dual-panel',
        sleepSeconds: 3600, batteryMv: 3450, batteryPercent: 10,
        results: [
          { outputId: ids[0], screenId: screens[0].id, status: 'received', displayStatus: 'displayed' },
          { outputId: ids[1], screenId: screens[1].id, status: 'failed', displayStatus: 'failed' },
        ],
      },
    });
    assert.equal(checkIn.status(), 200);
    assert.deepEqual((await checkIn.json()).outputs.map(output => [output.id, output.screen.id]),
      ids.map((id, index) => [id, screens[index].id]));
    const savedHardware = await (await request.get(hardwarePath)).json();
    assert.equal(savedHardware.assignments.find(assignment => assignment.outputId === ids[0]).status, 'displayed');
    assert.equal(savedHardware.assignments.find(assignment => assignment.outputId === ids[1]).status, 'display_failed');
    assert.equal(savedHardware.hostname, 'dual-panel');
    assert.equal(savedHardware.batteryMv, 3450);
    assert.equal(savedHardware.batteryPercent, 10);
    assert.equal((await save('PUT', hardwarePath + '/hostname', { hostname: 'hall-panel' })).requestedHostname, 'hall-panel');
    const rename = await request.post('/api/firmware/v1/check-in', {
      headers: { Authorization: 'Bearer ' + credential },
      data: { boardId: board.id, firmwareVersion: '0.7.2-firebeetle-battery', hostname: 'dual-panel' },
    });
    const queued = await rename.json();
    assert.equal(queued.hostname, 'hall-panel');
    assert.deepEqual(queued.outputs.map(output => output.id), ids);
    const batteryDiagnostics = {
      calibratedMv: 4210, legacyMv: 4285, adcMinMv: 2058, adcMaxMv: 2155, result: 'unstable',
    };
    const diagnosed = await request.post('/api/firmware/v1/check-in', {
      headers: { Authorization: 'Bearer ' + credential },
      data: { boardId: board.id, firmwareVersion: '0.7.2-firebeetle-battery', sleepSeconds: 3600, batteryDiagnostics },
    });
    assert.equal(diagnosed.status(), 200);
    const rejected = await (await request.get(hardwarePath)).json();
    assert.equal(rejected.batteryMv, null);
    assert.equal(rejected.batteryPercent, null);
    assert.deepEqual(rejected.batteryDiagnostics, { ...batteryDiagnostics, reportedAt: rejected.lastSeenAt });

    const returnTo = page.url();
    await page.goto('/devices/' + device.id);
    await page.getByRole('tab', { name: 'Hardware' }).click();
    const boardDetails = page.getByRole('region', { name: 'Device connection' });
    await boardDetails.getByText('Battery diagnostics', { exact: true }).click();
    await boardDetails.getByText('4.210 V', { exact: true }).waitFor();
    await boardDetails.getByText('4.285 V', { exact: true }).waitFor();
    await boardDetails.getByText('2.058 V to 2.155 V (97 mV spread)', { exact: true }).waitFor();
    await boardDetails.getByText('Rejected · ADC pin readings varied too much', { exact: true }).waitFor();
    assert.equal(await boardDetails.getByText('Battery', { exact: true }).count(), 0);
    await page.goto(returnTo);
    await page.getByRole('tab', { name: 'Hardware' }).click();

    const waking = await request.post('/api/firmware/v1/check-in', {
      headers: { Authorization: 'Bearer ' + credential },
      data: { boardId: board.id, firmwareVersion: '0.7.2-firebeetle-battery' },
    });
    assert.equal(waking.status(), 200);
    assert.deepEqual((await (await request.get(hardwarePath)).json()).batteryDiagnostics, rejected.batteryDiagnostics);

    const dailyWake = { time: '01:00', timezone: 'Europe/London' };
    await save('PUT', hardwarePath + '/daily-wake', dailyWake);
    await save('POST', hardwarePath + '/credential', { boardId: board.id, screenId: panel.id });
    const repaired = await (await request.get(hardwarePath)).json();
    assert.deepEqual(repaired.dailyWake, dailyWake);
    assert.equal(repaired.batteryDiagnostics, null);
    await save('POST', hardwarePath + '/credential', {
      boardId: board.id, screenId: panel.id, wakeIntervalSeconds: 1800,
    });
    const fixedWake = await (await request.get(hardwarePath)).json();
    assert.equal(fixedWake.wakeIntervalSeconds, 1800);
    assert.equal(fixedWake.dailyWake, null);

    await save('DELETE', '/api/devices/' + device.id, {});
  });

  await t.test('board setup defaults are encrypted and omitted from settings responses', async () => {
    const returnTo = page.url();
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Settings' }).click();
    await page.getByLabel('Default Wi-Fi name').fill('Fixture Wi-Fi');
    await page.getByLabel('Default Wi-Fi password').fill('fixture password');
    await page.getByLabel('Default board’s Inkstack address').fill('http://inkstack.example:9305/');
    await page.getByRole('button', { name: 'Save Settings' }).click();
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Default Wi-Fi password').inputValue(), '');
    const expected = { ssid: 'Fixture Wi-Fi', server: 'http://inkstack.example:9305', hasPassword: true };
    assert.deepEqual((await (await request.get('/api/settings')).json()).hardwareSetupDefaults, expected);
    assert.deepEqual(await (await request.get('/api/hardware/setup-defaults')).json(), expected);
    const changed = await save('PUT', '/api/settings', { hardwareSetupDefaults: {
      ssid: expected.ssid, server: expected.server,
    } });
    assert.deepEqual(changed.hardwareSetupDefaults, expected);

    const db = new Database(path.join(config, 'inkstack.db'), { readonly: true });
    try {
      const { value_json: raw } = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('hardware.setupDefaults');
      assert(!raw.includes('fixture password'));
      const { password } = JSON.parse(raw);
      assert.equal(password.version, 2);
      assert.equal(Buffer.from(password.iv, 'base64').length, 12);
      assert.equal(Buffer.from(password.tag, 'base64').length, 16);
    } finally {
      db.close();
    }
    const secretPath = '/api/hardware/setup-defaults/password';
    const denied = await fetch('http://127.0.0.1:' + port + secretPath, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ssid: expected.ssid }),
    });
    assert.equal(denied.status, 401);
    const wrongNetwork = await request.post(secretPath, { data: { ssid: 'Different network' } });
    assert.equal(wrongNetwork.status(), 409);
    assert(!JSON.stringify(await wrongNetwork.json()).includes('fixture password'));
    await page.goto(returnTo);
  });

  await t.test('EE04 checks in, fetches its assigned PNG and reports the result', async () => {
    const boardId = 'seeed-ee04';
    const bench = { boardId, firmwareVersion: '0.1.0-setup', wifiRssi: -61, uptimeSeconds: 5 };
    const hardwarePath = '/api/hardware/devices/' + device.id;
    const checkInPath = '/api/firmware/v1/check-in';

    const wizard = page.getByRole('dialog', { name: 'Flash & Pair' });
    const flash = page.getByRole('button', { name: 'Flash', exact: true });
    const next = wizard.getByRole('button', { name: 'Continue' });

    async function openFlashWifi() {
      await flash.click();
      await wizard.getByRole('heading', { name: 'Choose your hardware' }).waitFor();
      await next.click();
      await wizard.getByRole('heading', { name: 'Review Wi-Fi settings' }).waitFor();
      await wizard.getByLabel('Use saved Wi-Fi password').waitFor();
    }

    assert.equal((await request.post(checkInPath, { data: bench })).status(), 401);
    await page.getByRole('tab', { name: 'Hardware' }).click();
    const hardwareTab = await assertDeviceTabLayout('Hardware', 'Hardware');
    await hardwareTab.header.getByRole('button', { name: 'Flash', exact: true }).waitFor();
    assert.equal(await hardwareTab.panel.getByText('Board actions', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Unpair board', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Set up Wi-Fi' }).count(), 0);
    await page.getByLabel('Wake interval unit').selectOption('days');
    await page.getByLabel('Wake every').fill('1');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'serial', {
        configurable: true,
        value: { requestPort: async () => { throw new DOMException('No selection', 'NotFoundError'); } },
      });
    });
    await flash.click();
    await wizard.getByRole('combobox', { name: 'Board', exact: true }).selectOption(boardId);
    await wizard.getByRole('combobox', { name: 'Physical panel', exact: true }).selectOption('gdep073e01');
    const guide = wizard.getByRole('region', { name: 'Display connection guide' });
    await guide.getByText(/800 × 480 · 50-pin FPC/).waitFor();
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 700 });
    assert(await guide.evaluate(region => [...region.querySelectorAll('dd')].every(name => name.scrollWidth <= name.clientWidth)));
    await page.setViewportSize(desktop);
    await next.click();
    await wizard.getByLabel('Use saved Wi-Fi password').waitFor();
    assert.equal(await wizard.getByLabel('Wi-Fi network name').inputValue(), 'Fixture Wi-Fi');
    assert.equal(await wizard.getByLabel('Wi-Fi password', { exact: true }).inputValue(), '');
    assert.equal(await wizard.getByLabel('Board’s Inkstack address').inputValue(), 'http://inkstack.example:9305');
    const setupHostname = wizard.getByLabel('Board hostname');
    assert.equal(await setupHostname.inputValue(), 'test-display');
    await setupHostname.fill('with spaces');
    assert.equal(await setupHostname.evaluate(input => input.validity.patternMismatch), true);
    await setupHostname.fill('test-display');
    await wizard.getByLabel('Wi-Fi network name').fill('Cancelled override');
    assert.equal(await wizard.getByLabel('Use saved Wi-Fi password').count(), 0);
    await wizard.getByLabel('Wi-Fi password', { exact: true }).fill('cancelled password');
    await next.click();
    await wizard.getByRole('button', { name: 'Select USB board and flash' }).click();
    await wizard.getByText('Select the board’s USB port to continue.').waitFor();
    assert.match(await wizard.getByLabel('Setup diagnostic log').inputValue(), /stopped before Wi-Fi settings were sent/);
    assert(!await wizard.getByLabel('Setup diagnostic log').inputValue().then(value => value.includes('fixture password')));
    assert.equal(await (await request.get(hardwarePath)).json(), null);
    assert.equal((await request.get('/api/hardware/firmware/seeed-ee04/not-a-firmware-file')).status(), 404);
    assert.equal((await request.get('/api/hardware/firmware/seeed-ee04/unknown/application.bin')).status(), 404);
    assert.equal((await request.post(hardwarePath + '/credential', { data: { boardId, screenId: 'unknown' } })).status(), 400);
    await wizard.getByRole('button', { name: 'Close' }).click();
    await wizard.waitFor({ state: 'hidden' });
    await flash.click();
    await next.click();
    await wizard.getByLabel('Use saved Wi-Fi password').waitFor();
    assert(await wizard.getByLabel('Use saved Wi-Fi password').isChecked());
    await setupHostname.fill('Desk-Panel');
    await next.click();
    await page.route('**/assets/lib-*.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: [
        'export class Transport { async disconnect() {} }',
        'export class ESPLoader {',
        '  chip = { CHIP_NAME: "ESP32-S3" };',
        '  async main() {}',
        '  async writeFlash(options) {',
        '    window.firmwareWrites = (window.firmwareWrites ?? 0) + 1;',
        '    window.flashedAddresses = options.fileArray.map(file => file.address);',
        '    options.fileArray.forEach((file, i) => options.reportProgress(i, file.data.length, file.data.length));',
        '  }',
        '  async after() {}',
        '}',
      ].join('\n'),
    }));
    await page.evaluate(({ bench, checkInPath }) => {
      const encoder = new TextEncoder();
      let inbox;
      let signalsReady = false;
      const port = {
        readable: new ReadableStream({ start(controller) { inbox = controller; } }),
        writable: new WritableStream({
          async write(bytes) {
            const line = new TextDecoder().decode(bytes).trim();
            if (!signalsReady) return;
            if (line === 'INKSTACK_HELLO') {
              inbox.enqueue(encoder.encode('private serial output must stay hidden\nINKSTACK_READY seeed-ee04\n'));
              return;
            }
            const config = JSON.parse(line);
            if (config.ssid !== 'Fixture Wi-Fi' || config.password !== 'fixture password' || config.server !== 'http://inkstack.example:9305' || config.wakeIntervalSeconds !== 86400 || config.hostname !== 'desk-panel') {
              inbox.enqueue(encoder.encode('INKSTACK_CONFIG_ERROR\n'));
              return;
            }
            window.fixtureDeviceToken = config.token;
            await fetch(checkInPath, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.token },
              body: JSON.stringify({ ...bench, hostname: config.hostname }),
            });
            inbox.enqueue(encoder.encode('INKSTACK_SAVED\n'));
          },
        }),
        async setSignals(signals) {
          signalsReady = signals.dataTerminalReady === true && signals.requestToSend === true;
        },
        async open() {},
        async close() {},
      };
      Object.defineProperty(navigator, 'serial', {
        configurable: true,
        value: { requestPort: async () => port },
      });
    }, { bench, checkInPath });
    const [passwordResponse] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/hardware/setup-defaults/password')),
      page.getByRole('button', { name: 'Select USB board and flash' }).click(),
    ]);
    assert.equal(passwordResponse.headers()['cache-control'], 'no-store');
    await page.getByText('The board is paired and has checked in to Inkstack.').waitFor();
    assert.deepEqual(await page.evaluate(() => window.flashedAddresses), [0x0, 0x8000, 0xe000, 0x10000]);
    const token = await page.evaluate(() => window.fixtureDeviceToken);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const diagnostics = await page.getByLabel('Setup diagnostic log').inputValue();
    for (const hidden of ['Fixture Wi-Fi', 'fixture password', 'inkstack.example', token, 'private serial output']) assert(!diagnostics.includes(hidden));
    assert.match(diagnostics, /New board check-in received/);
    await wizard.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('region', { name: 'Device connection' }).getByText('Online', { exact: true }).waitFor();
    await page.waitForFunction(button => document.activeElement === button, await flash.elementHandle());
    assert(await flash.isVisible());
    await page.getByLabel('Display assignment').waitFor();
    await page.getByLabel('Wake every').waitFor();

    const beforeReflash = await (await request.get(hardwarePath)).json();
    await page.route('**' + hardwarePath, route => route.fulfill({ json: beforeReflash }));
    await openFlashWifi();
    await next.click();

    async function simulateLostUsb(expireVerification = false) {
      await page.evaluate(expire => {
        const now = Date.now;
        const port = {
          readable: new ReadableStream(),
          writable: new WritableStream({ write(bytes) {
            const line = new TextDecoder().decode(bytes).trim();
            if (line !== 'INKSTACK_HELLO') throw new Error('Unexpected setup write');
            // Advance the handshake deadline without slowing down the browser test.
            Date.now = () => now() + 13_000;
          } }),
          async setSignals() {}, async open() {}, async close() {
            Date.now = now;
            if (expire) {
              const time = performance.now.bind(performance);
              let calls = 0;
              performance.now = () => time() + (++calls > 3 ? 61_000 : 0);
            }
          },
        };
        Object.defineProperty(navigator, 'serial', {
          configurable: true, value: { requestPort: async () => port },
        });
      }, expireVerification);
    }

    await simulateLostUsb();
    await page.getByRole('button', { name: 'Select USB board and flash' }).click();
    await page.getByText(/Waiting for a new check-in over Wi-Fi/).waitFor();
    assert.equal(await page.getByText('The board checked in to Inkstack using its saved Wi-Fi settings.').count(), 0);
    assert.equal(await wizard.getByRole('alert').count(), 0);
    await page.unroute('**' + hardwarePath);
    const retainedCheckIn = await request.post(checkInPath, {
      data: { ...bench, hostname: beforeReflash.hostname }, headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal(retainedCheckIn.status(), 200);
    await page.getByText('The board checked in to Inkstack using its saved Wi-Fi settings.').waitFor();
    assert.match(await page.getByLabel('Setup diagnostic log').inputValue(), /USB did not reconnect after flashing/);
    await page.getByRole('button', { name: 'Done', exact: true }).click();

    const previousConnection = await (await request.get(hardwarePath)).json();
    assert.equal(previousConnection.screenProfileId, 'gdep073e01');
    assert.equal(previousConnection.wakeIntervalSeconds, 86400);
    assert.equal(previousConnection.hostname, 'desk-panel');
    await page.route('**' + hardwarePath, route => route.fulfill({ json: previousConnection }));
    await openFlashWifi();
    assert.equal(await setupHostname.inputValue(), 'desk-panel');
    await next.click();
    await simulateLostUsb(true);
    await wizard.getByRole('button', { name: 'Select USB board and flash' }).click();
    await wizard.getByRole('button', { name: 'Retry Wi-Fi setup' }).waitFor();
    await page.evaluate(() => { delete performance.now; });
    const writesBeforeRetry = await page.evaluate(() => window.firmwareWrites);
    await wizard.getByRole('button', { name: 'Retry Wi-Fi setup' }).click();
    await wizard.getByRole('heading', { name: 'Review Wi-Fi settings' }).waitFor();
    await page.getByLabel('Use saved Wi-Fi password').uncheck();
    await page.getByLabel('Wi-Fi password', { exact: true }).fill('one-off password');
    await page.getByLabel('Board’s Inkstack address').fill('http://other-inkstack.example:9305');
    await page.evaluate(({ bench, checkInPath }) => {
      const encoder = new TextEncoder();
      let inbox;
      const port = {
        readable: new ReadableStream({ start(controller) { inbox = controller; } }),
        writable: new WritableStream({ async write(bytes) {
          const line = new TextDecoder().decode(bytes).trim();
          if (line === 'INKSTACK_HELLO') { inbox.enqueue(encoder.encode('INKSTACK_READY seeed-ee04\n')); return; }
          const config = JSON.parse(line);
          if (config.ssid !== 'Fixture Wi-Fi' || config.password !== 'one-off password' ||
              config.server !== 'http://other-inkstack.example:9305') {
            inbox.enqueue(encoder.encode('INKSTACK_CONFIG_ERROR\n'));
            return;
          }
          window.fixtureDeviceToken = config.token;
          await fetch(checkInPath, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.token }, body: JSON.stringify(bench) });
          inbox.close(); // Settings worked, but USB disappeared before INKSTACK_SAVED.
        } }),
        async setSignals() {}, async open() {}, async close() {},
      };
      Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => port } });
    }, { bench, checkInPath });
    await next.click();
    await wizard.getByRole('button', { name: 'Connect USB and save Wi-Fi settings' }).click();
    await page.getByText(/Waiting for a new check-in over Wi-Fi/).waitFor();
    assert.equal(await page.getByText('The board is paired and has checked in to Inkstack.').count(), 0);
    await page.unroute('**' + hardwarePath);
    await page.getByText('The board is paired and has checked in to Inkstack.').waitFor();
    assert.match(await page.getByLabel('Setup diagnostic log').inputValue(), /USB did not confirm setup/);
    assert.equal(await page.evaluate(() => window.firmwareWrites), writesBeforeRetry);
    const replacementToken = await page.evaluate(() => window.fixtureDeviceToken);
    assert.notEqual(replacementToken, token);
    assert.equal((await request.post(checkInPath, { data: bench, headers: { Authorization: 'Bearer ' + token } })).status(), 401);
    await page.getByRole('button', { name: 'Done', exact: true }).click();

    const headers = { Authorization: 'Bearer ' + replacementToken };
    const post = (data = bench) => request.post(checkInPath, { data, headers });
    let checkIn = await post();
    assert.equal(checkIn.status(), 200);
    assert.deepEqual((await checkIn.json()).outputs, [{ id: 'display', screen: null }]);
    assert.equal((await post({ ...bench, boardId: 'unsupported' })).status(), 400);

    const [assignmentSaved] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(hardwarePath + '/assignment') && response.request().method() === 'PUT'),
      page.getByLabel('Display assignment').selectOption(screen.id),
    ]);
    assert(assignmentSaved.ok());
    const outputUrl = '/api/firmware/v1/outputs/display/' + screen.id + '.png';
    checkIn = await post();
    const assigned = (await checkIn.json()).outputs[0].screen;
    assert.equal(assigned.imagePath, outputUrl);
    assert.equal(assigned.id, screen.id);
    assert.equal((await request.get(outputUrl)).status(), 401);

    const image = await request.get(outputUrl, { headers });
    assert.equal(image.status(), 200);
    assert.deepEqual(await image.body(), png);
    const unchanged = await request.get(outputUrl, { headers: { ...headers, 'If-None-Match': image.headers().etag } });
    assert.equal(unchanged.status(), 304);
    assert.equal((await unchanged.body()).length, 0);

    await save('PUT', '/api/screens/' + screen.id, { flipOutput: true });
    const rotatedImage = await request.get(outputUrl, { headers: { ...headers, 'If-None-Match': image.headers().etag } });
    assert.equal(rotatedImage.status(), 200);
    const originalPixels = PNG.sync.read(png).data;
    const rotatedPixels = PNG.sync.read(await rotatedImage.body()).data;
    for (let offset = 0; offset < originalPixels.length; offset += 4) {
      assert.equal(rotatedPixels.readUInt32LE(originalPixels.length - offset - 4), originalPixels.readUInt32LE(offset));
    }
    await save('PUT', '/api/screens/' + screen.id, { flipOutput: false });
    publishedPng = await (await request.get(outputUrl, { headers })).body();
    assert.deepEqual(PNG.sync.read(publishedPng).data, originalPixels);

    const other = await save('POST', '/api/devices', { name: 'Other board' });
    const otherScreen = await save('POST', '/api/devices/' + other.id + '/screens', {
      name: 'Other screen', width: 400, height: 240, templateId: 'hub',
    });
    const otherImage = '/api/firmware/v1/outputs/display/' + otherScreen.id + '.png';
    assert.equal((await request.get(otherImage, { headers })).status(), 404);
    const invalid = await request.put(hardwarePath + '/assignment', {
      data: { outputId: 'display', screenId: otherScreen.id },
    });
    assert.equal(invalid.status(), 400);

    checkIn = await post({ ...bench, results: [{ outputId: 'display', screenId: screen.id, status: 'received' }] });
    assert.equal(checkIn.status(), 200);
    const status = await (await request.get(hardwarePath)).json();
    assert.equal(status.wifiRssi, bench.wifiRssi);
    assert.equal(status.firmwareVersion, bench.firmwareVersion);
    assert(status.lastSeenAt);
    assert.equal(status.assignments[0].status, 'received');
    for (const secret of [token, replacementToken]) assert(!JSON.stringify(status).includes(secret));
    await page.getByText('-61 dBm', { exact: true }).waitFor();
    await page.getByText('PNG received', { exact: true }).waitFor();
    const displayed = await post({
      ...bench, firmwareVersion: '0.3.0-spectra6',
      results: [{ outputId: 'display', screenId: screen.id, status: 'received', displayStatus: 'displayed' }],
    });
    assert.equal(displayed.status(), 200);
    await page.getByText('Image displayed', { exact: true }).waitFor();

    const hostnamePath = hardwarePath + '/hostname';
    const updateHostname = hostname => request.put(hostnamePath, { data: { hostname } });
    assert.equal((await updateHostname('new-desk')).status(), 409);
    assert.equal((await post({ ...bench, hostname: '-bad-name' })).status(), 400);
    const namedBoard = { ...bench, hostname: 'desk-panel' };
    assert((await post(namedBoard)).ok());
    assert.equal((await updateHostname('bad.example')).status(), 400);
    assert.equal((await updateHostname('a'.repeat(32))).status(), 400);
    assert.equal((await updateHostname('a'.repeat(31))).status(), 200);
    const hostnameField = page.getByLabel('Network hostname');
    await hostnameField.waitFor();
    await page.waitForFunction(input => input.value === 'a'.repeat(31), await hostnameField.elementHandle());
    await hostnameField.fill('New-Desk');
    const [hostnameSaved] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(hostnamePath)),
      page.getByRole('button', { name: 'Save hostname' }).click(),
    ]);
    assert(hostnameSaved.ok());
    await page.getByText(/Waiting for the board to report new-desk/).waitFor();
    const requested = await (await post(namedBoard)).json();
    assert.equal(requested.hostname, 'new-desk');
    assert.equal(requested.outputs[0].screen.id, screen.id);
    assert.equal((await (await post()).json()).hostname, undefined);
    assert.equal((await (await post({ ...namedBoard, hostname: 'new-desk' })).json()).hostname, undefined);
    const reported = await (await request.get(hardwarePath)).json();
    assert.equal(reported.hostname, 'new-desk');
    assert.equal(reported.requestedHostname, 'new-desk');
    await page.getByText('new-desk', { exact: true }).waitFor();
    assert.equal(await page.getByText(/Waiting for the board to report new-desk/).count(), 0);
    await page.getByLabel('Wake every').fill('2');
    const [wakeSave] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(hardwarePath + '/wake-interval')),
      page.getByRole('button', { name: 'Save wake interval' }).click(),
    ]);
    assert(wakeSave.ok());
    const wake = await post();
    assert.equal((await wake.json()).wakeIntervalSeconds, 172800);
    assert.equal((await post({ ...bench, batteryMv: 3480, sleepSeconds: 172800 })).status(), 200);
    await page.getByRole('region', { name: 'Device connection' }).getByText('Sleeping', { exact: true }).waitFor();
    await page.getByText('3.48 V', { exact: true }).waitFor();
    const sleeping = await (await request.get(hardwarePath)).json();
    assert.equal(sleeping.batteryMv, 3480);
    assert.equal(sleeping.batteryPercent, null);
    const planned = sleeping.nextWakeAt;
    assert.equal(sleeping.wakeComparison, null);
    assert(Math.abs(Date.parse(planned) - Date.now() - 172800_000) < 10_000);
    assert.equal((await request.put(hardwarePath + '/wake-interval', { data: { wakeIntervalSeconds: 1 } })).status(), 400);
    await page.getByLabel('Wake schedule').selectOption('daily');
    await page.getByLabel('Wake time').fill('01:00');
    await page.getByLabel('Time zone').fill('Europe/London');
    const [dailySave] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(hardwarePath + '/daily-wake')),
      page.getByRole('button', { name: 'Save daily wake' }).click(),
    ]);
    assert(dailySave.ok());
    assert.deepEqual((await dailySave.json()).dailyWake, { time: '01:00', timezone: 'Europe/London' });
    assert.equal((await request.put(hardwarePath + '/daily-wake', { data: { time: '01:00', timezone: 'Unknown/Zone' } })).status(), 400);
    const { dailyWakeDelay } = await import('../dist/hardware/dailyWake.js');
    const timelinePath = '/api/devices/' + device.id + '/history/timeline';
    const beforeWake = await (await request.get(timelinePath)).json();
    const dailyResponse = await (await post()).json();
    const firstWakeCheckIn = await (await request.get(hardwarePath)).json();
    assert.deepEqual(firstWakeCheckIn.wakeComparison, { expectedAt: planned, checkedInAt: firstWakeCheckIn.lastSeenAt });
    const { refreshAfterMs, ...whileAwake } = await (await request.get(timelinePath)).json();
    assert(refreshAfterMs > 0 && refreshAfterMs <= 5000);
    assert.deepEqual(whileAwake, beforeWake, 'the first report waits for the sleep report in History');
    assert.equal(dailyResponse.wakeIntervalSeconds,
      dailyWakeDelay({ time: '01:00', timezone: 'Europe/London' }, Date.parse(firstWakeCheckIn.lastSeenAt)));
    await page.getByLabel('Wake schedule').selectOption('interval');
    const [fixedSave] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(hardwarePath + '/wake-interval')),
      page.getByRole('button', { name: 'Save wake interval' }).click(),
    ]);
    assert.equal((await fixedSave.json()).dailyWake, null);
    const batteryReport = { ...bench, batteryMv: 2910, batteryPercent: 0, sleepSeconds: 172800 };
    assert.equal((await post({ ...batteryReport, batteryPercent: 101 })).status(), 400);
    assert.equal((await (await post(batteryReport)).json()).wakeIntervalSeconds, 172800);
    const afterSleepReport = await (await request.get(hardwarePath)).json();
    assert.deepEqual(afterSleepReport.wakeComparison, firstWakeCheckIn.wakeComparison);
    assert(afterSleepReport.nextWakeAt > planned);

    const boardDetails = page.getByRole('region', { name: 'Device connection' });
    await boardDetails.getByText('Next expected wake').waitFor();
    assert.equal(await boardDetails.getByText('Uptime at check-in').count(), 0);
    assert.equal((await fetch('http://127.0.0.1:' + port + timelinePath)).status, 401);
    const timelineResponse = await request.get(timelinePath);
    assert.equal(timelineResponse.headers()['cache-control'], 'no-store');
    const timeline = await timelineResponse.json();
    for (const secret of [token, replacementToken]) assert(!JSON.stringify(timeline).includes(secret));
    assert.equal(timeline.total, beforeWake.total + 1);
    const [cycleEntry] = timeline.entries;
    assert.equal(cycleEntry.kind, 'check-in');
    assert.equal(cycleEntry.checkIn.reportedAt, afterSleepReport.lastSeenAt);
    assert.equal(cycleEntry.checkIn.wakeCheckInAt, firstWakeCheckIn.lastSeenAt);
    assert.equal(cycleEntry.checkIn.nextWakeAt, afterSleepReport.nextWakeAt);
    assert.equal(cycleEntry.checkIn.expectedWakeAt, planned);
    assert.equal(cycleEntry.checkIn.wifiRssi, -61);
    assert.equal(cycleEntry.checkIn.uptimeSeconds, 5);
    assert.equal(cycleEntry.checkIn.batteryMv, 2910);
    assert.equal(cycleEntry.checkIn.batteryPercent, 0);
    await boardDetails.getByText('2.91 V (about 0%)', { exact: true }).waitFor();
    assert(timeline.entries.some(entry => entry.kind === 'check-in' &&
      entry.checkIn.nextWakeAt === planned && entry.checkIn.batteryMv === 3480));

    await page.getByRole('tab', { name: 'History' }).click();
    const wakeRow = page.getByRole('list', { name: 'Device history' }).getByRole('listitem').first();
    const summary = wakeRow.locator('summary');
    await summary.getByText('Board Check-In', { exact: true }).waitFor();
    assert.equal(await summary.locator('time').getAttribute('datetime'), firstWakeCheckIn.lastSeenAt);
    await summary.click();
    await wakeRow.getByText('Next Expected Wake', { exact: true }).waitFor();
    await wakeRow.getByText('Uptime', { exact: true }).waitFor();
    await wakeRow.getByText('Battery', { exact: true }).waitFor();
    await wakeRow.getByText('2.91 V (about 0%)', { exact: true }).waitFor();
    assert.equal(await wakeRow.getByText('Sleep reported', { exact: true }).count(), 0);
    assert.equal(await wakeRow.getByText('Check-in is recorded over Wi-Fi', { exact: false }).count(), 0);
    await wakeRow.getByText('Expected Wake', { exact: true }).waitFor();
    await wakeRow.getByText(/ early$/).waitFor();
    const expectedNextWake = await page.evaluate(timestamp => new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium', timeStyle: 'medium',
    }).format(new Date(timestamp)), afterSleepReport.nextWakeAt);
    assert.equal(await wakeRow.locator('time').last().textContent(), expectedNextWake);
    await wakeRow.getByText('-61 dBm', { exact: true }).waitFor();
    await wakeRow.getByText('5s', { exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Hardware' }).click();

    assert((await post()).ok());
    const waking = await (await request.get(hardwarePath)).json();
    assert.equal(waking.batteryPercent, 0, 'the last pre-sleep sample stays visible during the next refresh');
    assert((await post({ ...bench, sleepSeconds: 172800 })).ok());
    assert.equal((await (await request.get(hardwarePath)).json()).batteryPercent, null);

    const sameDay = await page.evaluate(() => {
      const wake = new Date(2026, 11, 2, 15, 23, 47);
      const expected = new Date(2026, 11, 2, 16, 3, 54);
      const next = new Date(2026, 11, 2, 16, 24, 23);
      const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
      return {
        wake: wake.toISOString(), expected: expected.toISOString(), next: next.toISOString(),
        expectedLabel: formatTime.format(expected), nextLabel: formatTime.format(next),
      };
    });
    const isTimelineRequest = url => url.pathname === timelinePath;
    let timelineRequests = 0;
    await page.route(isTimelineRequest, route => {
      timelineRequests++;
      return route.fulfill({
        json: timelineRequests === 1 ? { ...beforeWake, refreshAfterMs: 250 } : {
          ...timeline, entries: [{ ...cycleEntry, checkIn: {
            ...cycleEntry.checkIn, wakeCheckInAt: sameDay.wake, expectedWakeAt: sameDay.expected, nextWakeAt: sameDay.next,
          } }],
        },
      });
    });
    await page.getByRole('tab', { name: 'History' }).click();
    await wakeRow.locator(`summary time[datetime="${sameDay.wake}"]`).waitFor();
    assert.equal(timelineRequests, 2, 'History refreshes while a board report is pending');
    await wakeRow.locator('summary').click();
    await wakeRow.getByText('40m 7s early', { exact: true }).waitFor();
    const expectedWake = wakeRow.getByText('Expected Wake', { exact: true }).locator('..');
    assert.deepEqual(await expectedWake.locator('dd').allTextContents(),
      [sameDay.expectedLabel, '40m 7s early']);
    assert.deepEqual(await wakeRow.locator('time').allTextContents().then(values => values.slice(1)),
      [sameDay.expectedLabel, sameDay.nextLabel]);
    await page.getByRole('tab', { name: 'Hardware' }).click();
    await page.unroute(isTimelineRequest);

    const oldStatus = { ...status, lastSeenAt: new Date(Date.now() - 120_000).toISOString() };
    await page.route('**' + hardwarePath, route => route.fulfill({ json: oldStatus }));
    await page.getByRole('region', { name: 'Device connection' }).getByText('Offline', { exact: true }).waitFor();
    await page.unroute('**' + hardwarePath);
    await page.route('**' + hardwarePath, route => route.abort());
    await page.getByText('Status unavailable', { exact: true }).waitFor();
    await page.getByText(/Showing the last known details/).waitFor();
    await page.unroute('**' + hardwarePath);
    await post();
    await page.getByRole('region', { name: 'Device connection' }).getByText('Online', { exact: true }).waitFor();
    assert.equal(await page.getByText(/Showing the last known details/).count(), 0);

    await save('PUT', hardwarePath + '/assignment', { outputId: 'display', screenId: null });
    const stale = await post({ ...bench, results: [{ outputId: 'display', screenId: screen.id, status: 'received' }] });
    assert.deepEqual((await stale.json()).outputs, [{ id: 'display', screen: null }]);
    assert.equal((await request.get(outputUrl, { headers })).status(), 404);
    const cleared = await (await request.get(hardwarePath)).json();
    assert.equal(cleared.assignments[0].status, null);

    await flash.click();
    await wizard.getByText('Manual USB setup', { exact: true }).click();
    await wizard.getByRole('button', { name: 'Replace setup credential' }).click();
    const credentialDialog = page.getByRole('alertdialog', { name: 'Replace setup credential' });
    await page.route('**' + hardwarePath, route => route.abort(), { times: 1 });
    await credentialDialog.getByRole('button', { name: 'Replace credential' }).click();
    await credentialDialog.waitFor({ state: 'hidden' });
    await page.getByLabel('USB setup command').waitFor();
    await wizard.getByRole('alert').filter({ hasText: 'The setup credential is ready' }).waitFor();
    assert.equal((await post()).status(), 401);
    assert.equal((await (await request.get(hardwarePath)).json()).wakeComparison, null);
    const unpair = wizard.getByRole('button', { name: 'Unpair board' });
    await unpair.click();
    const unpairDialog = page.getByRole('alertdialog', { name: 'Unpair board' });
    await unpairDialog.getByRole('button', { name: 'Cancel' }).click();
    await unpairDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(button => document.activeElement === button, await unpair.elementHandle());
    await unpair.click();
    await unpairDialog.getByRole('button', { name: 'Unpair board' }).click();
    await unpairDialog.waitFor({ state: 'hidden' });
    await wizard.waitFor({ state: 'hidden' });
    await page.waitForFunction(button => document.activeElement === button, await flash.elementHandle());
    assert.equal(await (await request.get(hardwarePath)).json(), null);
    const unpairedTimeline = await (await request.get(timelinePath)).json();
    assert(unpairedTimeline.entries.some(entry => entry.kind === 'check-in' && entry.checkIn.id === cycleEntry.checkIn.id));
    await save('DELETE', '/api/devices/' + other.id, {});
    const defaults = await (await request.get('/api/hardware/setup-defaults')).json();
    assert.deepEqual(defaults, { ssid: 'Fixture Wi-Fi', server: 'http://inkstack.example:9305', hasPassword: true });
    const replaced = await save('PUT', '/api/settings', { hardwareSetupDefaults: { ssid: '', server: '' } });
    assert.deepEqual(replaced.hardwareSetupDefaults, { ssid: '', server: '', hasPassword: false });
  });

  await page.getByRole('tab', { name: 'Settings' }).click();
  const settingsTab = await assertDeviceTabLayout('Settings', 'Device settings');
  await settingsTab.panel.getByLabel('Device name').fill('Renamed display');
  await page.getByLabel('Generation schedule').selectOption('override');
  await page.getByLabel('Cron expression').fill('0 5 * * *');
  const smartGeneration = settingsTab.panel.getByRole('checkbox', { name: 'Smart generation' });
  assert.equal(await smartGeneration.isChecked(), false);
  await smartGeneration.check();
  await page.getByRole('button', { name: 'Save device settings' }).click();
  await page.getByRole('heading', { name: 'Renamed display' }).waitFor();
  assert.equal((await (await request.get('/api/devices/' + device.id)).json()).smartGeneration, true);
  const fixtureDb = new Database(path.join(config, 'inkstack.db'));
  try {
    const addRun = fixtureDb.prepare('INSERT INTO runs (id, device_id, started_at, status) VALUES (?, ?, ?, ?)');
    fixtureDb.transaction(() => {
      for (let offset = 0; offset < 55; offset++) {
        addRun.run('older-run-' + offset, device.id, new Date(Date.UTC(2020, 0, 1 + offset)).toISOString(), 'success');
      }
    })();
  } finally {
    fixtureDb.close();
  }
  const historyPath = '/api/devices/' + device.id + '/history/page';
  assert.equal((await fetch('http://127.0.0.1:' + port + historyPath)).status, 401);
  assert.equal((await request.get(historyPath + '?page=0')).status(), 400);
  const firstHistoryPage = await (await request.get(historyPath)).json();
  assert.equal(firstHistoryPage.runs.length, 15);
  const newestAgenda = firstHistoryPage.runs.find(run => run.screenIds.includes(screen.id));
  assert.equal(newestAgenda.previewRotations[screen.id], false);
  // Restore the file layout used by archives created before rotation metadata.
  await rm(path.join(config, 'history', device.id, newestAgenda.archiveTimestamp, 'preview-rotations.json'));
  const runPages = Math.ceil(firstHistoryPage.total / firstHistoryPage.pageSize);
  const lastHistoryPage = await (await request.get(historyPath + '?page=100')).json();
  assert.equal(lastHistoryPage.page, runPages);
  assert(lastHistoryPage.runs.some(run => run.id === 'older-run-0'));
  assert(lastHistoryPage.runs.every(run => run.screenIds.length === 0));

  const timelinePath = '/api/devices/' + device.id + '/history/timeline';
  assert.equal((await request.get(timelinePath + '?page=0')).status(), 400);
  const timeline = await (await request.get(timelinePath)).json();
  assert(timeline.total > firstHistoryPage.total);
  const pages = Math.ceil(timeline.total / timeline.pageSize);
  const combinedEntries = [...timeline.entries];
  for (let number = 2; number <= pages; number++) {
    combinedEntries.push(...(await (await request.get(timelinePath + '?page=' + number)).json()).entries);
  }
  assert.equal(combinedEntries.length, timeline.total);
  const timestamps = combinedEntries.map(entry => entry.kind === 'generation'
    ? entry.run.startedAt : entry.checkIn.wakeCheckInAt ?? entry.checkIn.reportedAt);
  assert.deepEqual(timestamps, [...timestamps].sort().reverse());
  const archiveIndex = combinedEntries.findIndex(entry => entry.kind === 'generation' && entry.run.id === newestAgenda.id);
  assert(archiveIndex >= 0);
  const archivePage = 1 + Math.floor(archiveIndex / timeline.pageSize);

  await page.getByRole('tab', { name: 'History' }).click();
  const historyTab = await assertDeviceTabLayout('History', 'History');
  await historyTab.panel.getByRole('list', { name: 'Device history' }).waitFor();
  const pagination = page.getByRole('navigation', { name: 'History pagination' });
  await pagination.getByText(`Page 1 of ${pages}`).waitFor();
  assert(await pagination.getByRole('button', { name: 'Previous' }).isDisabled());
  await pagination.getByRole('button', { name: 'Next' }).click();
  await pagination.getByText(`Page 2 of ${pages}`).waitFor();
  assert.equal(await page.getByRole('list', { name: 'Device history' }).getByRole('listitem').count(), 15);
  await pagination.getByRole('button', { name: 'Previous' }).click();
  await pagination.getByText(`Page 1 of ${pages}`).waitFor();
  for (let number = 2; number <= archivePage; number++) {
    await pagination.getByRole('button', { name: 'Next' }).click();
    await pagination.getByText(`Page ${number} of ${pages}`).waitFor();
  }
  const archiveRow = page.getByRole('list', { name: 'Device history' }).getByRole('listitem')
    .filter({ has: page.locator('summary time[datetime="' + newestAgenda.startedAt + '"]') });
  await archiveRow.locator('summary').click();
  const archive = archiveRow.getByRole('button', { name: 'Agenda · PNG' });
  const previewDialog = page.getByRole('dialog', { name: 'Preview: Agenda' });
  await page.route(url => url.pathname.startsWith('/api/devices/' + device.id + '/history/')
    && url.pathname.endsWith('/' + screen.id + '.png'),
  route => route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' } }), { times: 1 });
  await archive.click();
  await previewDialog.getByText('This PNG preview could not be loaded.').waitFor();
  await previewDialog.getByRole('button', { name: 'Close preview' }).click();
  await previewDialog.waitFor({ state: 'hidden' });

  const tabCount = context.pages().length;
  await archive.click();
  const archiveImage = previewDialog.getByRole('img', { name: 'Archived PNG for Agenda' });
  await archiveImage.evaluate(image => image.decode());
  assert.equal(context.pages().length, tabCount);
  const archivePath = await archiveImage.getAttribute('src');
  assert.equal(await archiveImage.evaluate(image => getComputedStyle(image).rotate), 'none');
  assert.equal(await previewDialog.getByRole('button', { name: 'Rotate preview 180°' }).count(), 0);
  assert.equal(await previewDialog.getByRole('link', { name: 'Open Original PNG' }).getAttribute('href'), archivePath);
  const archiveResponse = await request.get(archivePath);
  assert.deepEqual(await archiveResponse.body(), png);
  assert.equal((await fetch('http://127.0.0.1:' + port + archivePath)).status, 401);
  const historyViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 540 });
  assert(await previewDialog.evaluate(dialog => {
    const bounds = dialog.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= window.innerWidth && bounds.bottom <= window.innerHeight;
  }));
  await page.keyboard.press('Escape');
  await previewDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(button => button === document.activeElement, await archive.elementHandle());
  await page.setViewportSize(historyViewport);
  await pagination.getByText(`Page ${archivePage} of ${pages}`).waitFor();

  sourceAvailable = false;
  await page.getByRole('tab', { name: 'Screens' }).click();
  await generateScreen();
  await page.getByRole('alert').getByText('Unable to load source', { exact: false }).waitFor();
  assert.equal(await page.getByText('Generated “Agenda”.', { exact: true }).count(), 0);
  assert.deepEqual(await (await request.get(imageUrl)).body(), publishedPng);

  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Devices', exact: true }).click();
  await page.getByRole('heading', { name: 'Needs attention' }).waitFor();
  await page.getByRole('img', { name: 'Latest generated image for Agenda' }).waitFor();
  await page.getByRole('link', { name: /Renamed display · Generation failed/ }).click();
  await page.getByRole('heading', { name: 'History' }).waitFor();
  const failedRunRow = page.getByRole('list', { name: 'Device history' }).getByRole('listitem').first();
  await failedRunRow.locator('summary').click();
  await failedRunRow.getByText('Unable to load source', { exact: false }).waitFor();
  await failedRunRow.locator('summary').click();
  await failedRunRow.getByText('Unable to load source', { exact: false }).waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Screens' }).click();
  await editScreen.click();
  assert.equal(await page.getByRole('tab', { name: 'Image link' }).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Edit screen: Agenda' }).waitFor({ state: 'hidden' });
  await page.waitForFunction(button => document.activeElement === button, await editScreen.elementHandle());

  const previewTabCount = context.pages().length;
  await previewScreen.click();
  const latestImage = screenDialog.getByRole('img', { name: 'Latest generated PNG for Agenda' });
  await latestImage.evaluate(image => image.decode());
  assert.equal(context.pages().length, previewTabCount);
  assert.match(await latestImage.getAttribute('src'), /\/api\/screens\/.+\/preview\.png/);
  assert.equal(await imageLink.getAttribute('href'), imageUrl);
  const previewBounds = await screenDialog.boundingBox();
  const copyBounds = await screenDialog.getByRole('button', { name: 'Copy', exact: true }).boundingBox();
  const replaceBounds = await screenDialog.getByRole('button', { name: 'Replace image link' }).boundingBox();
  assert(previewBounds.width <= 827);
  assert(Math.abs(copyBounds.y - replaceBounds.y) < 2);
  assert(replaceBounds.x >= copyBounds.x + copyBounds.width);
  const replaceLink = screenDialog.getByRole('button', { name: 'Replace image link' });
  const replaceDialog = page.getByRole('alertdialog', { name: 'Replace image link' });
  await replaceLink.click();
  await replaceDialog.getByText('The current link will stop working.').waitFor();
  await replaceDialog.getByRole('button', { name: 'Cancel' }).click();
  await replaceDialog.waitFor({ state: 'hidden' });
  assert.equal(await imageLink.getAttribute('href'), imageUrl);
  await page.waitForFunction(button => document.activeElement === button, await replaceLink.elementHandle());
  await replaceLink.click();
  await replaceDialog.getByRole('button', { name: 'Replace link' }).click();
  await replaceDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(old => {
    const link = document.querySelector('[role="dialog"] a[href^="/images/"]');
    return link && link.getAttribute('href') !== old;
  }, imageUrl);
  const replacement = await imageLink.getAttribute('href');
  assert.equal((await request.get(imageUrl)).status(), 404);
  assert.deepEqual(await (await request.get(replacement)).body(), publishedPng);
  // Simulate a LAN HTTP page where the Clipboard API is unavailable.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await screenDialog.getByRole('button', { name: 'Copy', exact: true }).click();
  await screenDialog.getByRole('button', { name: 'Copied', exact: true }).waitFor();
  await page.evaluate(() => { delete navigator.clipboard; });
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), new URL(replacement, page.url()).href);
  await screenDialog.getByRole('button', { name: 'Close preview' }).click();
  await screenDialog.waitFor({ state: 'hidden' });
  await previewScreen.click();
  assert.equal(await imageLink.getAttribute('href'), replacement);
  await page.keyboard.press('Escape');
  await screenDialog.waitFor({ state: 'hidden' });
  await editScreen.click();

  const batch = await request.post('/api/generate/all', { data: {} });
  assert.equal(batch.status(), 422);
  assert.match((await batch.json()).error, /Renamed display/);
  const duplicateLinks = await request.put('/api/screens/' + screen.id + '/sources', {
    data: { links: [{ slotId: 'calendars', sourceId: source.id }, { slotId: 'calendars', sourceId: source.id }] },
  });
  assert.equal(duplicateLinks.status(), 400);
  assert.equal((await (await request.get('/api/screens/' + screen.id)).json()).sourceLinks.length, 1);

  const invalidEdit = await request.put('/api/screens/' + screen.id, {
    data: { templateId: 'hub', links: [{ slotId: 'calendars', sourceId: source.id }] },
  });
  assert.equal(invalidEdit.status(), 400);
  assert.equal((await (await request.get('/api/screens/' + screen.id)).json()).templateId, 'calendar');

  await page.getByRole('tab', { name: 'Content' }).click();
  await page.getByLabel('Template', { exact: true }).selectOption('hub');
  const clockSection = newScreenEditor.locator('summary').filter({ hasText: 'Clock' });
  await clockSection.getByText('No source selected', { exact: true }).waitFor();
  assert.equal(await newScreenEditor.locator('details[open]').count(), 0);
  await clockSection.click();
  const hubTimeFormat = newScreenEditor.getByLabel('Time Format');
  await hubTimeFormat.waitFor({ state: 'hidden' });
  await newScreenEditor.getByLabel('Clock source', { exact: true }).selectOption({ label: 'Kitchen clock' });
  assert.equal(await hubTimeFormat.inputValue(), 'h24');
  await hubTimeFormat.selectOption('h12');
  await newScreenEditor.getByLabel('Show Time', { exact: true }).uncheck();
  await hubTimeFormat.waitFor({ state: 'hidden' });
  await newScreenEditor.getByLabel('Show Time', { exact: true }).check();
  assert.equal(await hubTimeFormat.inputValue(), 'h12');
  await clockSection.getByText('Kitchen clock · 12-hour').waitFor();
  const weatherSection = newScreenEditor.locator('summary').filter({ hasText: 'Weather' });
  await weatherSection.getByText('No sources available', { exact: true }).waitFor();
  await weatherSection.click();
  async function assertOpenHover(section) {
    await page.mouse.move(0, 0);
    const colour = await section.evaluate(header => getComputedStyle(header).backgroundColor);
    await section.hover();
    assert.equal(await section.evaluate(header => getComputedStyle(header).backgroundColor), colour);
  }
  await assertOpenHover(weatherSection);
  assert.equal(await clockSection.locator('..').getAttribute('open'), null);
  assert.equal(await newScreenEditor.getByLabel('Weather source').isDisabled(), true);
  await newScreenEditor.getByLabel('Show Temperature').waitFor({ state: 'hidden' });
  await newScreenEditor.locator('summary').filter({ hasText: 'Layout' }).click();
  const panelPosition = newScreenEditor.getByLabel('Panel Position');
  assert.equal(await panelPosition.inputValue(), 'bottom');
  assert.deepEqual(await panelPosition.locator('option').allTextContents(), ['Left', 'Bottom']);
  await panelPosition.selectOption('left');
  const panelOpacity = newScreenEditor.getByLabel('Panel Opacity');
  const positionBounds = await panelPosition.boundingBox();
  const opacityBounds = await panelOpacity.boundingBox();
  assert(positionBounds && opacityBounds && Math.abs(positionBounds.y - opacityBounds.y) < 3);
  assert(opacityBounds.x >= positionBounds.x + positionBounds.width);
  const editorViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 650 });
  const narrowPosition = await panelPosition.boundingBox();
  const narrowOpacity = await panelOpacity.boundingBox();
  assert(narrowPosition && narrowOpacity && narrowOpacity.y > narrowPosition.y + narrowPosition.height);
  await page.setViewportSize(editorViewport);
  await newScreenEditor.getByLabel('Show Info Panel').uncheck();
  await panelPosition.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Display' }).click();
  await page.getByRole('tab', { name: 'Content' }).click();
  await newScreenEditor.getByLabel('Show Info Panel').check();
  assert.equal(await panelPosition.inputValue(), 'left');
  await page.getByRole('tab', { name: 'Display' }).click();
  const displayTab = newScreenEditor.getByRole('tabpanel', { name: 'Display' });
  const screenSection = displayTab.locator('summary').filter({ hasText: 'Screen' });
  await screenSection.getByText('800 × 480 px').waitFor();
  await screenSection.click();
  await displayTab.getByLabel('Width (px)').waitFor();
  const outputSection = displayTab.locator('summary').filter({ hasText: 'Rotation & output' });
  await outputSection.click();
  await assertOpenHover(outputSection);
  await displayTab.getByLabel('Width (px)').waitFor({ state: 'hidden' });
  const rotate = displayTab.getByRole('switch', { name: 'Rotate display 180°' });
  const originalRotation = await rotate.isChecked();
  await rotate.check();
  assert.equal(await displayTab.getByRole('switch', { name: 'Rotate the preview back' }).count(), 0);
  await rotate.uncheck();
  await rotate.setChecked(originalRotation);
  await displayTab.locator('summary').filter({ hasText: 'Fonts' }).click();
  const fontPicker = displayTab.getByRole('combobox', { name: 'Font family' });
  await fontPicker.click();
  await page.getByRole('option', { name: /Use device font/ }).waitFor();
  await page.getByRole('option', { name: 'Fixture Mono', exact: true }).click();
  await fontPicker.getByText('Fixture Mono').waitFor();
  await fontPicker.click();
  await page.getByRole('option', { name: 'Custom font…' }).click();
  await displayTab.getByLabel('Custom font family').fill('sans-serif, serif');
  const fontSize = displayTab.getByLabel('Base body font size (px)');
  await fontSize.fill('');
  await page.getByRole('tab', { name: 'Content' }).click();
  await page.getByRole('button', { name: 'Save screen' }).click();
  await newScreenEditor.getByRole('alert').waitFor();
  await fontSize.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'edit-screen-font-size');
  await fontSize.fill('25');
  await page.getByRole('button', { name: 'Save screen' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const switched = await (await request.get('/api/screens/' + screen.id)).json();
  assert.equal(switched.templateId, 'hub');
  assert.equal(switched.baseBodyFontPx, 25);
  assert.equal(switched.fontFamilyOverride, 'sans-serif, serif');
  assert.equal(switched.templateSettings.timeFormat, 'h12');
  assert.equal(switched.templateSettings.panelPosition, 'left');
  assert.deepEqual(switched.sourceLinks.map(link => [link.slotId, link.sourceId]), [['clock', clockSource.id]]);

  const unavailableImage = await save('POST', '/api/sources', {
    name: 'Unavailable photo', providerId: 'url_image',
    config: { url: 'http://127.0.0.1:' + calendar.address().port + '/photo.png' },
  });
  const hubLinks = [
    { slotId: 'clock', sourceId: clockSource.id },
    { slotId: 'image', sourceId: unavailableImage.id },
  ];
  const dailyHub = { displayMode: 'compact', showTime: false, imageEnabled: false };
  await save('PUT', '/api/screens/' + screen.id, { links: hubLinks, templateSettings: dailyHub });
  const hubGenerationUrl = '/api/generate/screen/' + screen.id;
  await save('POST', hubGenerationUrl, {});
  const dailyPng = await (await request.get(replacement)).body();
  assert.notDeepEqual(dailyPng, png);
  const hubImage = PNG.sync.read(dailyPng);
  assert.deepEqual([hubImage.width, hubImage.height], [800, 480]);

  async function latestHubRun() {
    const { runs } = await (await request.get('/api/devices/' + device.id + '/history/page')).json();
    return runs[0];
  }
  assert.equal((await latestHubRun()).errorMessage, null);

  const partialSettings = { ...dailyHub, dateStyle: 'day_name_only', imageEnabled: true };
  await save('PUT', '/api/screens/' + screen.id, { templateSettings: partialSettings });
  await save('POST', hubGenerationUrl, {});
  const partialPng = await (await request.get(replacement)).body();
  assert.notDeepEqual(partialPng, dailyPng);
  const partialRun = await latestHubRun();
  assert.equal(partialRun.status, 'success');
  assert.match(partialRun.errorMessage, /Unable to load source "Unavailable photo"/);
  assert.deepEqual(partialRun.screenIds, [screen.id]);

  const corruptImage = await save('POST', '/api/sources', {
    name: 'Corrupt photo', providerId: 'url_image',
    config: { url: 'http://127.0.0.1:' + calendar.address().port + '/corrupt.png' },
  });
  const corruptLink = { slotId: 'image', sourceId: corruptImage.id };
  await save('PUT', '/api/screens/' + screen.id, { links: [hubLinks[0], corruptLink] });
  await save('POST', hubGenerationUrl, {});
  assert.match((await latestHubRun()).errorMessage, /No displayable content from source "Corrupt photo"/);

  await save('PUT', '/api/screens/' + screen.id, { links: [corruptLink] });
  const totalFailure = await request.post(hubGenerationUrl, { data: {} });
  assert.equal(totalFailure.status(), 400);
  assert.match((await totalFailure.json()).error, /No displayable content from source "Corrupt photo"/);
  assert.equal((await latestHubRun()).status, 'failed');
  assert.deepEqual(await (await request.get(replacement)).body(), partialPng);
  await save('PUT', '/api/screens/' + screen.id, {
    links: hubLinks.slice(0, 1), templateSettings: switched.templateSettings,
  });

  const invalidSettings = await request.put('/api/settings', {
    data: { timezone: 'Invalid/Timezone', historyMaxRunsPerDevice: 1 },
  });
  assert.equal(invalidSettings.status(), 400);
  assert.notEqual((await (await request.get('/api/settings')).json()).historyMaxRunsPerDevice, 1);

  await save('PUT', '/api/settings', {
    allowCustomProviders: true, allowCustomTemplates: true, historyMaxRunsPerDevice: 1,
    locale: 'fr-FR', timezone: 'America/Los_Angeles',
  });
  await save('PUT', '/api/plugins/provider/fixture_weather/enabled', { enabled: true });
  const forecastSource = await save('POST', '/api/sources', { name: 'Forecast fixture', providerId: 'fixture_weather' });
  await save('PUT', '/api/screens/' + screen.id, {
    links: [{ slotId: 'weather', sourceId: forecastSource.id }],
    templateSettings: dailyHub,
  });
  await page.reload();
  await page.getByRole('heading', { name: switched.name, exact: true }).getByRole('button').click();
  const hubEditor = page.getByRole('dialog', { name: 'Edit screen: ' + switched.name });
  await hubEditor.locator('summary').filter({ hasText: 'Weather' }).click();
  const weatherMode = hubEditor.getByLabel('Weather Mode', { exact: true });
  assert.equal(await weatherMode.inputValue(), 'current');
  const showTemperature = hubEditor.getByRole('switch', { name: 'Show Temperature', exact: true });
  const showStatus = hubEditor.getByRole('switch', { name: 'Show Status', exact: true });
  const showHumidity = hubEditor.getByRole('switch', { name: 'Show Humidity', exact: true });
  assert(await showHumidity.isVisible());
  const hubViewport = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 800 });
  async function checkWeatherRows(columns) {
    const sourceBox = await hubEditor.getByLabel('Weather source', { exact: true }).boundingBox();
    const modeBox = await weatherMode.boundingBox();
    const temperatureBox = await showTemperature.boundingBox();
    const statusBox = await showStatus.boundingBox();
    assert.equal(modeBox.width, sourceBox.width);
    assert(modeBox.y + modeBox.height <= temperatureBox.y);
    if (columns === 2) {
      assert.equal(temperatureBox.y, statusBox.y);
      assert(temperatureBox.x < statusBox.x);
    } else {
      assert.equal(temperatureBox.x, statusBox.x);
      assert(temperatureBox.y < statusBox.y);
    }
  }
  await checkWeatherRows(2);
  await weatherMode.selectOption('today');
  await showHumidity.waitFor({ state: 'hidden' });
  await checkWeatherRows(2);
  await page.setViewportSize({ width: 390, height: 800 });
  await checkWeatherRows(1);
  await page.setViewportSize(hubViewport);
  await hubEditor.getByRole('button', { name: 'Save screen' }).click();
  await hubEditor.waitFor({ state: 'hidden' });
  await save('POST', hubGenerationUrl, {});
  const forecastRun = await latestHubRun();
  assert.equal(forecastRun.status, 'success');
  assert.equal(forecastRun.errorMessage, null);

  const album = await save('POST', '/api/sources', {
    name: 'Fixture album', providerId: 'folder_source', config: { path: folder, rotationMode: 'alpha' },
  });
  const singlePhoto = await save('POST', '/api/sources', {
    name: 'Fixture URL photo', providerId: 'url_image',
    config: { url: 'http://127.0.0.1:' + calendar.address().port + '/landscape.png' },
  });
  const folderHub = await save('POST', '/api/devices/' + device.id + '/screens', {
    name: 'Folder Hub', width: 80, height: 48, templateId: 'hub',
  });
  await save('PUT', '/api/screens/' + folderHub.id + '/sources', {
    links: [{ slotId: 'image', sourceId: album.id }],
  });

  await page.reload();
  const folderHubName = page.getByRole('heading', { name: 'Folder Hub', exact: true }).getByRole('button');
  const folderEditor = page.getByRole('dialog', { name: 'Edit screen: Folder Hub' });
  async function openBackgroundSettings() {
    await folderHubName.click();
    await folderEditor.locator('summary').filter({ hasText: 'Background image' }).click();
  }
  async function saveFolderSettings() {
    await folderEditor.getByRole('button', { name: 'Save screen' }).click();
    await folderEditor.waitFor({ state: 'hidden' });
  }
  async function renderedPhotoPixels(target = folderHub) {
    await save('POST', '/api/generate/screen/' + target.id, {});
    const response = await request.get('/images/' + target.publicToken + '.png');
    const photo = PNG.sync.read(await response.body());
    const pixel = (x, y) => [...photo.data.subarray((y * photo.width + x) * 4, (y * photo.width + x) * 4 + 3)];
    return [pixel(0, 24), pixel(79, 24)];
  }
  await openBackgroundSettings();
  const photoLayout = folderEditor.getByLabel('Photo Layout', { exact: true });
  assert.equal(await photoLayout.inputValue(), 'smart');
  assert.deepEqual(await photoLayout.locator('option').allTextContents(), ['Smart', 'Match screen']);
  await folderEditor.getByRole('button', { name: 'Cancel' }).click();
  await folderEditor.waitFor({ state: 'hidden' });
  assert.deepEqual(await renderedPhotoPixels(), [red, blue]);

  await save('PUT', '/api/screens/' + folderHub.id, {
    templateSettings: { photoLayout: 'single_photo', imageFit: 'contain' },
  });
  await page.reload();
  await openBackgroundSettings();
  assert.equal(await photoLayout.inputValue(), 'smart');
  await photoLayout.selectOption('match_screen');
  await saveFolderSettings();
  assert.deepEqual(await renderedPhotoPixels(), [green, green]);

  await openBackgroundSettings();
  await folderEditor.getByLabel('Background Image source', { exact: true }).selectOption(singlePhoto.id);
  await photoLayout.waitFor({ state: 'hidden' });
  assert.equal(await folderEditor.getByLabel('Image Fit', { exact: true }).count(), 0);
  await saveFolderSettings();
  assert.deepEqual(await renderedPhotoPixels(), [green, green]);
  await save('DELETE', '/api/screens/' + folderHub.id, {});

  const databasePath = path.join(directory, 'config', 'inkstack.db');
  const keyPath = path.join(directory, 'config', '.smb-credentials-key');
  const keySetting = 'storage.sourceCredentialsKey';
  function withDatabase(fn, readonly = false) {
    const db = new Database(databasePath, { readonly });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  }
  const storedConfig = id => withDatabase(db =>
    JSON.parse(db.prepare('SELECT config_json FROM sources WHERE id = ?').get(id).config_json), true);
  const readKeySetting = () => withDatabase(db =>
    db.prepare('SELECT value_json FROM settings WHERE key = ?').get(keySetting)?.value_json, true);

  await t.test('generation history gives distinct credential recovery instructions', async () => {
    const photoConfig = { url: 'http://127.0.0.1:' + calendar.address().port + '/landscape.png' };
    const photo = await save('POST', '/api/sources', {
      name: 'Credential recovery photo', providerId: 'url_image', config: photoConfig,
    });
    const recoveryHub = await save('POST', '/api/devices/' + device.id + '/screens', {
      name: 'Credential recovery Hub', width: 320, height: 192, templateId: 'hub',
    });
    const links = [{ slotId: 'image', sourceId: photo.id }, { slotId: 'clock', sourceId: clockSource.id }];
    await save('PUT', '/api/screens/' + recoveryHub.id + '/sources', { links });
    const generateUrl = '/api/generate/screen/' + recoveryHub.id;
    const keyValue = readKeySetting();
    const updateKey = value => withDatabase(db => db.prepare('UPDATE settings SET value_json = ? WHERE key = ?')
      .run(value, keySetting));

    withDatabase(db => db.prepare("UPDATE sources SET config_json = json_set(config_json, '$.url.tag', ?) WHERE id = ?")
      .run('damaged-fixture-tag', photo.id));
    await save('POST', generateUrl, {});
    const partial = await latestHubRun();
    assert.equal(partial.status, 'success');
    assert.match(partial.errorMessage, /Source "Credential recovery photo".*Re-enter it in Sources/);
    assert(!partial.errorMessage.includes('damaged-fixture-tag'));

    await save('PUT', '/api/sources/' + photo.id, { config: photoConfig });
    await save('POST', generateUrl, {});
    assert.equal((await latestHubRun()).errorMessage, null);

    await save('PUT', '/api/screens/' + recoveryHub.id + '/sources', { links: links.slice(0, 1) });
    try {
      for (const invalidKey of [JSON.stringify('invalid-fixture-key'), undefined]) {
        if (invalidKey === undefined) {
          withDatabase(db => db.prepare('DELETE FROM settings WHERE key = ?').run(keySetting));
        } else {
          updateKey(invalidKey);
        }
        const failed = await request.post(generateUrl, { data: {} });
        assert.equal(failed.status(), 400);
        const run = await latestHubRun();
        assert.equal(run.status, 'failed');
        assert.match(run.errorMessage, /Source "Credential recovery photo".*Restore a complete Inkstack database backup/);
        assert(!run.errorMessage.includes('Re-enter'));
      }
    } finally {
      withDatabase(db => db.prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)')
        .run(keySetting, keyValue));
    }

    await page.goto('/devices/' + device.id);
    await page.getByRole('tab', { name: 'History' }).click();
    const newestRun = page.getByRole('list', { name: 'Device history' }).getByRole('listitem').first();
    await newestRun.locator('summary').click();
    await newestRun.getByText('Restore a complete Inkstack database backup', { exact: false }).waitFor();
    await save('POST', generateUrl, {});
    assert.equal((await latestHubRun()).errorMessage, null);
    await save('DELETE', '/api/screens/' + recoveryHub.id, {});
    await save('DELETE', '/api/sources/' + photo.id, {});
    await page.goto('/devices/' + device.id);
  });

  await t.test('encrypts and redacts provider secrets and preserves them on edit', async () => {
    const weather = await save('POST', '/api/sources', {
      name: 'Synthetic weather key', providerId: 'openweathermap', config: { apiKey: 'original-weather-key', lat: 0, lon: 0 },
    });
    assert.equal(weather.config.apiKey, undefined);
    assert.equal(storedConfig(weather.id).apiKey.version, 2);
    assert.equal(source.config.url, undefined);
    assert.equal(storedConfig(source.id).url.version, 2);
    assert.equal(storedConfig(singlePhoto.id).url.version, 2);
    assert.equal(JSON.parse(readKeySetting()).length, 64);
    await assert.rejects(stat(keyPath), { code: 'ENOENT' });

    await stopServer();
    const legacyKey = 'plaintext-weather-key-from-backup';
    withDatabase(db => db.prepare("UPDATE sources SET config_json = json_set(config_json, '$.apiKey', ?) WHERE id = ?")
      .run(legacyKey, weather.id));
    assert((await readFile(databasePath)).includes(legacyKey));
    assert.equal(await startServer(port), port);
    assert.equal(storedConfig(weather.id).apiKey.version, 2);
    const migrated = await (await request.get('/api/sources/' + weather.id)).json();
    assert.equal(migrated.config.apiKey, undefined);
    const editedWeather = await save('PUT', '/api/sources/' + weather.id, { config: { ...migrated.config, apiKey: '' } });
    assert.equal(editedWeather.config.apiKey, undefined);
    assert.equal(editedWeather.config.lat, 0);
    assert.equal(storedConfig(weather.id).apiKey.version, 2);
    assert(!(await readFile(databasePath)).includes(legacyKey));

    await page.goto('/sources');
    await page.getByRole('button', { name: 'Synthetic weather key', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit source: Synthetic weather key' });
    const input = dialog.getByLabel('API Key', { exact: true });
    assert.equal(await input.inputValue(), '');
    await dialog.getByRole('button', { name: 'Save source', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await save('DELETE', '/api/sources/' + weather.id, {});
    await page.goto('/devices/' + device.id);
  });

  await t.test('reads an authenticated SMB album directly and keeps its password out of source responses', {
    skip: !process.env.INKSTACK_TEST_SMB_HOST,
  }, async () => {
    const config = {
      server: process.env.INKSTACK_TEST_SMB_HOST,
      share: 'photos', folder: 'Album #1', username: 'fixture', password: 'disposable-smb-test-pass',
      rotationMode: 'alpha',
    };
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Sources' }).click();
    await page.getByRole('button', { name: 'Add Source', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Add Source' });
    await editor.getByLabel('Source Name').fill('Network test photos');
    await editor.getByLabel('Provider Type').selectOption('smb_folder');
    for (const [label, key] of [
      ['Server', 'server'], ['Share', 'share'],
      ['Username', 'username'], ['Password', 'password'],
    ]) await editor.getByLabel(label, { exact: true }).fill(config[key]);
    await editor.getByLabel('Username', { exact: true }).fill('WORKGROUP\\fixture');
    for (const label of ['Subfolder (optional)', 'Domain (optional)', 'Rotation Mode']) {
      assert.equal(await editor.getByLabel(label, { exact: true }).count(), 0);
    }
    await editor.getByRole('button', { name: 'Browse folders', exact: true }).click();
    await editor.getByRole('button', { name: 'Album #1', exact: true }).click();
    await editor.getByText('No subfolders', { exact: true }).waitFor();
    await editor.getByRole('button', { name: 'Up one folder', exact: true }).click();
    await editor.getByRole('button', { name: 'Album #1', exact: true }).click();
    await editor.getByRole('button', { name: 'Use this folder', exact: true }).click();
    await editor.getByText('Album #1', { exact: true }).waitFor();
    await editor.getByRole('button', { name: 'Test connection' }).click();
    await editor.getByText('Connected. 3 supported photos found.', { exact: true }).waitFor();
    await editor.getByRole('button', { name: 'Create Source' }).click();
    await editor.waitFor({ state: 'hidden' });

    const created = (await (await request.get('/api/sources')).json()).find(item => item.name === 'Network test photos');
    assert(created);
    assert.equal(created.config.folder, config.folder);
    assert.equal(created.config.username, config.username);
    assert.equal(created.config.domain, 'WORKGROUP');
    assert.equal(created.config.rotationMode, 'random');
    assert.equal(created.config.password, undefined);
    const source = await save('PUT', '/api/sources/' + created.id, {
      config: { ...created.config, rotationMode: config.rotationMode },
    });
    const qualifiedConfig = { ...source.config, username: 'WORKGROUP\\fixture', domain: undefined };
    const qualifiedTest = await save('POST', '/api/sources/test', {
      providerId: 'smb_folder', sourceId: source.id, config: qualifiedConfig,
    });
    assert.equal(qualifiedTest.photoCount, 3);
    const changedDomain = await request.post('/api/sources/test', {
      data: { providerId: 'smb_folder', sourceId: source.id, config: { ...qualifiedConfig, username: 'OTHER\\fixture' } },
    });
    assert.equal(changedDomain.status(), 400);
    assert.match((await changedDomain.json()).error, /Password is required/);
    assert.equal(storedConfig(source.id).password.version, 1);
    const browseSaved = await save('POST', '/api/sources/smb/folders', {
      sourceId: source.id, config: { ...qualifiedConfig, folder: '' },
    });
    assert.deepEqual(browseSaved.folders, ['Album #1']);

    await stopServer();
    const database = await open(databasePath, 'r');
    try {
      assert.equal((await database.stat()).mode & 0o777, 0o600);
      assert(!(await database.readFile()).includes(config.password));
    } finally {
      await database.close();
    }
    const keyValue = readKeySetting();
    withDatabase(db => db.prepare('DELETE FROM settings WHERE key = ?').run(keySetting));
    await writeFile(keyPath, randomBytes(32), { mode: 0o600 });
    assert.equal(await startServer(port), port);
    assert.equal(readKeySetting(), undefined);
    const missingKey = await request.post('/api/sources/test', {
      data: { providerId: 'smb_folder', sourceId: source.id, config: source.config },
    });
    assert.equal(missingKey.status(), 400);
    assert.match((await missingKey.json()).error, /Restore a complete Inkstack database backup/);
    const saveWithoutKey = await request.post('/api/sources', {
      data: { name: 'Missing-key test', providerId: 'smb_folder', config },
    });
    assert.equal(saveWithoutKey.status(), 400);
    assert.match((await saveWithoutKey.json()).error, /Restore the database with its credentials key/);
    const editWithoutKey = await request.put('/api/sources/' + source.id, { data: { config } });
    assert.equal(editWithoutKey.status(), 400);
    assert.match((await editWithoutKey.json()).error, /Restore the database with its credentials key/);
    assert.equal(readKeySetting(), undefined);

    await stopServer();
    await writeFile(keyPath, Buffer.from(JSON.parse(keyValue), 'hex'), { mode: 0o600 });
    assert.equal(await startServer(port), port);
    assert.equal(readKeySetting(), keyValue);
    await rm(keyPath);
    await stopServer();
    assert.equal(await startServer(port), port);

    const edited = await save('PUT', '/api/sources/' + source.id, { config: { ...qualifiedConfig, password: '' } });
    assert.equal(edited.config.password, undefined);
    assert.equal(edited.config.domain, 'WORKGROUP');
    assert.equal(edited.config.rotationMode, 'alpha');
    const detail = await (await request.get('/api/sources/' + source.id)).json();
    assert.equal(detail.config.password, undefined);
    const tested = await save('POST', '/api/sources/test', {
      providerId: 'smb_folder', sourceId: source.id, config: source.config,
    });
    assert.equal(tested.photoCount, 3);
    const wrongPassword = await request.post('/api/sources/test', {
      data: { providerId: 'smb_folder', config: { ...config, password: 'invalid-test-password' } },
    });
    assert.equal(wrongPassword.status(), 400);
    const wrongMessage = (await wrongPassword.json()).error;
    assert.match(wrongMessage, /denied/i);
    assert(!wrongMessage.includes('invalid-test-password'));
    const movedCredential = await request.post('/api/sources/test', {
      data: { providerId: 'smb_folder', sourceId: source.id, config: { ...source.config, server: 'different.invalid' } },
    });
    assert.equal(movedCredential.status(), 400);
    assert.match((await movedCredential.json()).error, /Password is required/);

    const hub = await save('POST', '/api/devices/' + device.id + '/screens', {
      name: 'Network Folder Hub', width: 80, height: 48, templateId: 'hub',
    });
    await save('PUT', '/api/screens/' + hub.id + '/sources', { links: [{ slotId: 'image', sourceId: source.id }] });
    assert.deepEqual(await renderedPhotoPixels(hub), [red, blue]);
    await save('PUT', '/api/screens/' + hub.id, { templateSettings: { photoLayout: 'match_screen' } });
    assert.deepEqual(await renderedPhotoPixels(hub), [green, green]);
    await save('DELETE', '/api/screens/' + hub.id, {});
    await save('DELETE', '/api/sources/' + source.id, {});
    await page.goto('/devices/' + device.id);
  });


  await save('PUT', '/api/plugins/provider/fixture_provider/enabled', { enabled: true });
  await save('PUT', '/api/plugins/template/fixture_template/enabled', { enabled: true });
  const customSource = await save('POST', '/api/sources', { name: 'Fixture source', providerId: 'fixture_provider' });
  assert.deepEqual(customSource.config, { enabled: true });
  const customScreen = await save('POST', '/api/devices/' + device.id + '/screens', {
    name: 'Fixture screen', width: 400, height: 240, baseBodyFontPx: 28, templateId: 'fixture_template',
    fontFamilyOverride: 'sans-serif',
  });
  await save('PUT', '/api/screens/' + customScreen.id + '/sources', {
    links: [{ slotId: 'message', sourceId: customSource.id }],
  });
  const render = async () => {
    await save('POST', '/api/generate/screen/' + customScreen.id, {});
    return (await request.get('/images/' + customScreen.publicToken + '.png')).body();
  };
  await page.reload();
  await page.getByRole('heading', { name: 'Fixture screen' }).getByRole('button').click();
  const fixtureEditor = page.getByRole('dialog', { name: 'Edit screen: Fixture screen' });
  assert.equal(await fixtureEditor.getByLabel('message source', { exact: true }).inputValue(), customSource.id);
  const fixtureStyle = fixtureEditor.getByLabel('Style', { exact: true });
  assert.equal(await fixtureStyle.inputValue(), '');
  assert.deepEqual(await fixtureStyle.locator('option').allTextContents(), ['Not set', 'Plain', 'Bold']);
  await fixtureEditor.getByRole('button', { name: 'Cancel' }).click();

  const renderedDefault = await render();
  assert.deepEqual([...PNG.sync.read(renderedDefault).data.subarray(0, 4)], [255, 0, 0, 255]);
  const families = await (await request.get('/api/fonts')).json();
  for (const family of [...bundledFonts, 'Fixture Mono']) {
    assert(families.includes(family));
    await save('PUT', '/api/screens/' + customScreen.id, { fontFamilyOverride: family });
    assert(!(await render()).equals(renderedDefault), family + ' should change the rendered text');
  }
  await save('PUT', '/api/screens/' + customScreen.id, { fontFamilyOverride: 'Missing Fixture Font, sans-serif' });
  assert((await render()).equals(renderedDefault), 'The missing font should fall back to sans-serif');
  await save('PUT', '/api/screens/' + customScreen.id, { fontFamilyOverride: 'Fixture Mono' });
  const withFont = await render();
  assert.notDeepEqual(withFont, renderedDefault);

  await save('PUT', '/api/screens/' + customScreen.id, { flipOutput: true });
  const originalPixels = PNG.sync.read(withFont).data;
  const flippedPng = await render();
  const flippedPixels = PNG.sync.read(flippedPng).data;
  const expectedFlip = Buffer.alloc(originalPixels.length);
  for (let offset = 0; offset < originalPixels.length; offset += 4) {
    originalPixels.copy(expectedFlip, originalPixels.length - offset - 4, offset, offset + 4);
  }
  assert.deepEqual(flippedPixels, expectedFlip);
  await save('PUT', '/api/screens/' + customScreen.id, { flipOutput: false });
  const historyView = await context.newPage();
  try {
    await historyView.goto(new URL('/devices/' + device.id, page.url()).href);
    await historyView.getByRole('tab', { name: 'History' }).click();
    const runRow = historyView.getByRole('list', { name: 'Device history' }).getByRole('listitem').first();
    await runRow.locator('summary').click();
    await runRow.getByRole('button', { name: 'Fixture screen · PNG' }).click();
    const rotatedArchive = historyView.getByRole('dialog', { name: 'Preview: Fixture screen' });
    const rotatedImage = rotatedArchive.getByRole('img', { name: 'Archived PNG for Fixture screen' });
    assert.equal(await rotatedImage.evaluate(image => getComputedStyle(image).rotate), '180deg');
    assert.equal(await rotatedArchive.getByRole('button', { name: 'Rotate preview 180°' }).count(), 0);
    const originalPath = await rotatedArchive.getByRole('link', { name: 'Open Original PNG' }).getAttribute('href');
    assert.deepEqual(await (await request.get(originalPath)).body(), flippedPng);
  } finally {
    await historyView.close();
  }
  await save('PUT', '/api/screens/' + customScreen.id, { flipOutput: true, einkProcessingEnabled: true });
  const processed = PNG.sync.read(await render()).data;
  const expectedPalette = new Set(['000000', 'ffffff', 'ff0000', '00ff00', '0000ff', 'ffff00']);
  for (let offset = 0; offset < processed.length; offset += 4) {
    assert(expectedPalette.has(processed.toString('hex', offset, offset + 3)));
  }
  const archives = await (await request.get('/api/devices/' + device.id + '/history')).json();
  assert.equal(archives.length, 1);

  await save('PUT', '/api/settings', { allowCustomProviders: false });
  const renderDisabled = await request.post('/api/generate/screen/' + customScreen.id, { data: {} });
  assert.equal(renderDisabled.status(), 400);
  await save('PUT', '/api/settings', { allowCustomProviders: true });
  await render();

  const deleteFixture = page.getByRole('button', { name: 'Delete screen: Fixture screen' });
  await deleteFixture.click();
  await screenDeleteDialog.getByRole('button', { name: 'Delete screen' }).click();
  await screenDeleteDialog.waitFor({ state: 'hidden' });
  await deleteFixture.waitFor({ state: 'hidden' });
  assert.equal((await request.get('/api/screens/' + customScreen.id)).status(), 404);
  assert.equal((await request.get('/images/' + customScreen.publicToken + '.png')).status(), 404);

  const getLatest = async (deviceId = device.id) =>
    (await (await request.get('/api/devices/' + deviceId + '/runs')).json())[0];
  const waitForRunAfter = async (oldId, deviceId) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const latest = await getLatest(deviceId);
      if (latest?.status === 'success' && latest.id !== oldId) return latest.id;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.fail('Expected a scheduled render');
  };

  let latest = (await getLatest()).id;
  await save('PUT', '/api/settings', { globalCron: '*/2 * * * * *' });
  await save('PUT', '/api/devices/' + device.id, { scheduleMode: 'global' });
  latest = await waitForRunAfter(latest);
  await save('PUT', '/api/settings', { globalCron: '0 0 1 1 *' });
  await save('PUT', '/api/devices/' + device.id, { scheduleMode: 'override', scheduleCron: '*/2 * * * * *' });
  latest = await waitForRunAfter(latest);
  await save('PUT', '/api/devices/' + device.id, { scheduleCron: '0 0 1 1 *' });

  const hardwarePath = '/api/hardware/devices/' + device.id;
  const boardId = 'seeed-ee04';
  const { credential } = await save('POST', hardwarePath + '/credential', { boardId });
  const reportWake = (sleepSeconds, boardCredential = credential) => request.post('/api/firmware/v1/check-in', {
    headers: { Authorization: 'Bearer ' + boardCredential },
    data: { boardId, firmwareVersion: 'fixture', sleepSeconds },
  });

  assert((await reportWake(3600)).ok());
  const probe = await save('POST', '/api/devices', { name: 'ZZ scheduler probe', enabled: false });
  const probePath = '/api/devices/' + probe.id;
  await save('POST', probePath + '/screens', { name: 'Probe', width: 400, height: 240, templateId: 'hub' });
  await save('PUT', '/api/settings', { globalCron: '*/2 * * * * *' });
  await save('PUT', '/api/devices/' + device.id, { scheduleMode: 'global' });
  await save('PUT', probePath, { enabled: true });
  // The scheduler visits the devices by name, so the probe proves it processed the target first.
  const probeRun = await waitForRunAfter(undefined, probe.id);
  assert.equal((await getLatest()).id, latest, 'a future wake suppresses the fixed schedule');
  await save('PUT', probePath, { scheduleMode: 'override', scheduleCron: '0 0 1 1 *', smartGeneration: true });
  assert((await reportWake(60)).ok());
  const upcoming = await (await request.get(hardwarePath)).json();
  assert.equal(upcoming.wakeComparison, null, 'an early sleep report revises the pending estimate');
  latest = await waitForRunAfter(latest);
  assert((await getLatest()).startedAt < upcoming.nextWakeAt);
  const { credential: probeCredential } = await save('POST', '/api/hardware/devices/' + probe.id + '/credential', { boardId });
  assert((await reportWake(60, probeCredential)).ok());
  await waitForRunAfter(probeRun, probe.id);
  assert.equal((await getLatest()).id, latest, 'the same estimate triggers only one generation');
  await save('DELETE', probePath, {});
  const missedWake = new Date(Date.now() - 120_000).toISOString();
  const schedulerDb = new Database(path.join(config, 'inkstack.db'));
  try {
    schedulerDb.prepare('UPDATE hardware_devices SET next_wake_at = ?, smart_generation_attempted = 0 WHERE device_id = ?')
      .run(missedWake, device.id);
  } finally {
    schedulerDb.close();
  }
  await waitForRunAfter(latest);
  assert((await reportWake()).ok());
  const overdue = await (await request.get(hardwarePath)).json();
  assert.deepEqual(overdue.wakeComparison, { expectedAt: missedWake, checkedInAt: overdue.lastSeenAt });
  await save('DELETE', hardwarePath, {});
  await page.getByRole('link', { name: 'Devices', exact: true }).first().click();
  await page.getByRole('button', { name: 'Disable device: Renamed display' }).click();
  await page.getByText('Generation paused', { exact: true }).waitFor();
  assert.equal((await (await request.get('/api/devices/' + device.id)).json()).enabled, false);
  assert(await page.getByRole('button', { name: 'Generate all', exact: true }).isDisabled());
  const manualGenerate = page.getByRole('button', { name: 'Generate screens for Renamed display' });
  await manualGenerate.click();
  await page.getByText('Generated screen images for “Renamed display”.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Enable device: Renamed display' }).click();
  await page.getByRole('button', { name: 'Disable device: Renamed display' }).waitFor();
  assert.equal((await (await request.get('/api/devices/' + device.id)).json()).enabled, true);
  await page.getByRole('button', { name: 'Delete device: Renamed display' }).click();
  const deviceDeleteDialog = page.getByRole('alertdialog', { name: 'Delete device' });
  await deviceDeleteDialog.getByText(/and all of its screens/).waitFor();
  await deviceDeleteDialog.getByRole('button', { name: 'Delete device' }).click();
  await deviceDeleteDialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Add your first device' }).waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('Add your first device'));
  assert.equal((await request.get('/api/devices/' + device.id)).status(), 404);
});
