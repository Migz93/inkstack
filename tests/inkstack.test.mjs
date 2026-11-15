import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

test('admin can publish a screen and a failed render preserves the current PNG', { timeout: 60_000 }, async t => {
  const workspace = process.cwd();
  const directory = await mkdtemp(path.join(tmpdir(), 'inkstack-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = path.join(directory, 'app');
  await mkdir(app);
  await Promise.all([
    symlink(path.join(workspace, 'src/providers'), path.join(app, 'providers')),
    symlink(path.join(workspace, 'src/templates'), path.join(app, 'templates')),
    symlink(path.join(workspace, 'migrations'), path.join(app, 'migrations')),
    symlink(path.join(workspace, 'ui'), path.join(app, 'ui')),
  ]);

  let sourceAvailable = true;
  const calendar = createServer((_request, response) => {
    if (!sourceAvailable) {
      response.writeHead(503).end();
      return;
    }
    response.setHeader('Content-Type', 'text/calendar');
    response.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Inkstack//Fixture//EN\r\nEND:VCALENDAR\r\n');
  });
  calendar.listen(0, '127.0.0.1');
  await once(calendar, 'listening');
  t.after(() => new Promise(resolve => calendar.close(resolve)));

  const server = spawn(process.execPath, ['dist/index.js'], {
    env: { ...process.env, CONFIG_DIR: path.join(directory, 'config'), APP_DIR: app, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', chunk => { serverLog += chunk; });
  server.stderr.on('data', chunk => { serverLog += chunk; });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill();
      await once(server, 'exit');
    }
  });
  let port;
  for (let i = 0; i < 100; i++) {
    port = /InkStack running on port (\d+)/.exec(serverLog)?.[1];
    if (port || server.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(port, serverLog);

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:' + port });
  const page = await context.newPage();
  const request = context.request;
  const password = randomBytes(18).toString('hex');

  await page.goto('/');
  await page.getByLabel('Username').fill('test-admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm Password').fill(password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await page.getByRole('button', { name: 'Sign In' }).waitFor();
  await page.getByLabel('Username').fill('test-admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();

  async function save(method, url, data) {
    const response = await request.fetch(url, { method, data });
    assert(response.ok(), await response.text());
    return response.json();
  }

  const device = await save('POST', '/api/devices', { name: 'Test Display' });
  const source = await save('POST', '/api/sources', {
    name: 'Test Calendar', providerId: 'ical_url', category: 'calendar',
    config: { url: 'http://127.0.0.1:' + calendar.address().port + '/calendar.ics' },
  });
  const screen = await save('POST', '/api/devices/' + device.id + '/screens', {
    name: 'Agenda', width: 800, height: 480, templateId: 'calendar',
  });
  await page.goto('/devices/' + device.id);
  await page.getByRole('button', { name: 'Configure screen' }).click();
  await page.getByText(source.name, { exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Generate this screen' }).click();

  await page.waitForFunction(() => {
    const preview = document.querySelector('img[alt="Preview of Agenda"]');
    return preview?.complete && preview.naturalWidth === 800 && preview.naturalHeight === 480;
  });
  const imageUrl = '/images/' + screen.publicToken + '.png';
  const response = await request.get(imageUrl);
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /image\/png/);
  const png = await response.body();
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 800);
  assert.equal(png.readUInt32BE(20), 480);

  await page.getByRole('button', { name: 'Device settings' }).click();
  await page.getByLabel('Device name').fill('Renamed display');
  await page.getByLabel('Generation schedule').selectOption('override');
  await page.getByLabel('Cron expression').fill('0 5 * * *');
  await page.getByRole('button', { name: 'Save device settings' }).click();
  await page.getByRole('heading', { name: 'Renamed display - Screens' }).waitFor();
  await page.getByRole('button', { name: 'Generation history' }).click();
  const archive = page.getByRole('link', { name: 'Agenda · PNG' });
  await archive.waitFor();
  const archiveResponse = await request.get(await archive.getAttribute('href'));
  assert.deepEqual(await archiveResponse.body(), png);
  assert.equal((await fetch('http://127.0.0.1:' + port + await archive.getAttribute('href'))).status, 401);

  sourceAvailable = false;
  await page.getByRole('button', { name: 'Generate this screen' }).click();
  await page.getByRole('alert').getByText('Unable to load source', { exact: false }).waitFor();
  assert.deepEqual(await (await request.get(imageUrl)).body(), png);

  await page.getByRole('button', { name: 'Configure screen' }).click();
  await page.getByRole('button', { name: 'Screen Settings' }).click();
  await page.getByRole('button', { name: 'Sharing' }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Regenerate image link' }).click();
  const link = page.getByRole('link', { name: /\/images\/.+\.png$/ });
  await page.waitForFunction(old => {
    const link = [...document.querySelectorAll('a')].find(element => element.getAttribute('href')?.startsWith('/images/'));
    return link && link.getAttribute('href') !== old;
  }, imageUrl);
  assert.equal((await request.get(imageUrl)).status(), 404);
  assert.deepEqual(await (await request.get(await link.getAttribute('href'))).body(), png);
});
