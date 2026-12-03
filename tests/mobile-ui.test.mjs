import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chromium, devices, webkit } from 'playwright';
import { csrfRequests } from './csrf-requests.mjs';

async function startApp(t) {
  const app = await mkdtemp(path.join(tmpdir(), 'inkstack-mobile-'));
  let server;
  t.after(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
    await rm(app, { recursive: true, force: true });
  });

  // Match the runtime layout even when the devcontainer has not set APP_DIR.
  const workspace = process.cwd();
  await Promise.all([
    symlink(path.join(workspace, 'src/providers'), path.join(app, 'providers')),
    symlink(path.join(workspace, 'src/templates'), path.join(app, 'templates')),
    symlink(path.join(workspace, 'fonts'), path.join(app, 'fonts')),
    symlink(path.join(workspace, 'migrations'), path.join(app, 'migrations')),
    symlink(path.join(workspace, 'ui'), path.join(app, 'ui')),
  ]);
  server = spawn(process.execPath, ['dist/index.js'], {
    env: { ...process.env, APP_DIR: app, CONFIG_DIR: path.join(app, 'config'), PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stderr.on('data', chunk => { output += chunk; });
  server.stdout.on('data', chunk => { output += chunk; });
  for (let attempt = 0; attempt < 100; attempt++) {
    const port = /InkStack running on port (\d+)/.exec(output)?.[1];
    if (port) return 'http://127.0.0.1:' + port;
    if (server.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('Inkstack did not start: ' + output);
}

async function assertNoPageOverflow(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), page.url());
}

async function assertInViewport(control) {
  const bounds = await control.boundingBox();
  const viewport = control.page().viewportSize();
  assert(bounds && bounds.x >= -1 && bounds.y >= -1 &&
    bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1,
  `${await control.textContent()} fits in the viewport: ${JSON.stringify(bounds)}`);
}

async function assertTouchHeight(control) {
  assert((await control.boundingBox()).height >= 44, `${await control.textContent()} has a 44px touch target`);
}

for (const { engine, profile, portrait, landscape, skip } of [
  { engine: chromium, profile: 'Pixel 7', portrait: { width: 360, height: 720 }, landscape: { width: 800, height: 360 }, skip: false },
  { engine: webkit, profile: 'iPhone 15', portrait: { width: 320, height: 568 }, landscape: { width: 844, height: 320 }, skip: process.env.INKSTACK_TEST_MOBILE_WEBKIT !== '1' },
]) {
  test(`mobile admin flows in ${engine.name()}`, { skip, timeout: 90_000 }, async t => {
    const baseURL = await startApp(t);
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ ...devices[profile], baseURL });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.setViewportSize(portrait);
    const username = 'mobile-admin';
    const password = randomBytes(16).toString('hex');
    const signIn = page.getByRole('button', { name: 'Sign In' });
    const usernameField = page.getByLabel('Username');
    const passwordField = page.getByLabel('Password', { exact: true });

    await page.goto('/');
    await usernameField.tap();
    assert.equal(await usernameField.evaluate(input => getComputedStyle(input).fontSize), '16px');
    await usernameField.fill(username);
    await passwordField.fill(password);
    const confirmation = page.getByLabel('Confirm Password');
    await page.setViewportSize(landscape);
    await confirmation.tap();
    await confirmation.fill(password);
    await page.getByRole('button', { name: 'Create Account' }).tap();
    await signIn.waitFor();
    await assertNoPageOverflow(page);
    await usernameField.tap();
    await usernameField.fill(username);
    await passwordField.fill(password);
    await signIn.tap();
    await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor();

    const menu = page.getByRole('button', { name: 'Open navigation' });
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    async function navigate(name) {
      await menu.tap();
      await drawer.getByRole('link', { name, exact: true }).tap();
      await drawer.waitFor({ state: 'hidden' });
    }
    await assertTouchHeight(menu);
    await menu.tap();
    await drawer.getByRole('button', { name: username }).tap();
    const changePassword = drawer.getByRole('menuitem', { name: 'Change Password' });
    await assertInViewport(changePassword);
    await changePassword.tap();
    const passwordDialog = page.getByRole('dialog', { name: 'Change Password' });
    await passwordDialog.getByRole('button', { name: 'Close dialog' }).tap();
    await passwordDialog.waitFor({ state: 'hidden' });

    const addDevice = page.getByRole('button', { name: 'Add your first device' });
    await addDevice.tap();
    const deviceDialog = page.getByRole('dialog', { name: 'Add device' });
    const deviceName = 'Mobile display';
    await deviceDialog.getByLabel('Device name').tap();
    await deviceDialog.getByLabel('Device name').fill(deviceName);
    await deviceDialog.getByRole('button', { name: 'Create device' }).tap();
    await deviceDialog.waitFor({ state: 'hidden' });
    const deviceLink = page.getByRole('link', { name: deviceName, exact: true });
    const deviceApi = '/api' + await deviceLink.getAttribute('href');
    async function save(method, url, data) {
      const response = await csrfRequests(context.request).fetch(url, { method, data });
      assert(response.ok(), method + ' ' + url + ' returned ' + response.status());
      return response.json();
    }
    const clock = await save('POST', '/api/sources', { name: 'Fixture clock', providerId: 'system_time', config: {} });
    async function generatePortrait(screen) {
      await save('PUT', '/api/screens/' + screen.id + '/sources', {
        links: [{ slotId: 'clock', sourceId: clock.id, position: 0 }],
      });
      await save('POST', '/api/generate/screen/' + screen.id, {});
    }

    // The tall preview must fit alongside its actions in short landscape.
    for (const name of ['Agenda', 'Photos', 'Weather']) {
      const screen = await save('POST', deviceApi + '/screens', { name, width: 480, height: 800, templateId: 'hub' });
      if (name === 'Photos') await generatePortrait(screen);
    }

    await page.setViewportSize(portrait);
    await page.reload();
    const carousel = page.getByRole('list', { name: 'Screen previews' });
    const next = page.getByRole('button', { name: 'Next screens' });
    await assertTouchHeight(next);
    await next.tap();
    await page.waitForFunction(() => document.querySelector('[aria-label="Screen previews"]').scrollLeft > 0);

    if (engine === chromium) {
      await page.getByRole('button', { name: 'Previous screens' }).tap();
      await page.waitForFunction(() => document.querySelector('[aria-label="Screen previews"]').scrollLeft === 0);
      await carousel.scrollIntoViewIfNeeded();
      const { x, y, width } = await carousel.boundingBox();
      const cdp = await context.newCDPSession(page);
      try {
        const point = fraction => ({ x: x + width * fraction, y: y + 32 });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(0.85)] });
        for (const fraction of [0.7, 0.55, 0.4, 0.25, 0.1]) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(fraction)] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForFunction(() => document.querySelector('[aria-label="Screen previews"]').scrollLeft > 0);
      } finally {
        await cdp.detach();
      }
    }
    await assertNoPageOverflow(page);
    await carousel.getByRole('button', { name: 'Preview Photos' }).tap();
    const previewDialog = page.getByRole('dialog', { name: 'Preview: Photos' });
    await previewDialog.getByRole('img').evaluate(image => image.decode());
    await previewDialog.getByRole('button', { name: 'Close preview' }).tap();

    await deviceLink.tap();
    const name = 'Mobile portrait screen';
    await page.getByRole('button', { name: 'Add screen' }).tap();
    const addScreen = page.getByRole('dialog', { name: 'Add screen' });
    await addScreen.getByLabel('Screen name').tap();
    await addScreen.getByLabel('Screen name').fill('New screen');
    await addScreen.getByLabel('Template').selectOption('hub');
    await addScreen.getByLabel('Width (px)').fill('480');
    await addScreen.getByLabel('Height (px)').fill('800');
    const createScreen = addScreen.getByRole('button', { name: 'Create screen' });
    await assertInViewport(createScreen);
    await createScreen.tap();
    const editor = page.getByRole('dialog', { name: 'Edit screen: New screen' });
    await editor.getByRole('tab', { name: 'Display' }).tap();
    await editor.locator('summary').filter({ hasText: 'Screen' }).tap();
    await editor.getByLabel('Screen name').tap();
    await editor.getByLabel('Screen name').fill(name);
    await page.setViewportSize(landscape);
    const saveScreen = editor.getByRole('button', { name: 'Save screen' });
    await assertInViewport(saveScreen);

    // Headless browsers do not open an OS keyboard. Simulate its viewport
    // resize and pan while keeping the page layout at the landscape size.
    await page.evaluate(() => {
      Object.defineProperties(window.visualViewport, {
        height: { configurable: true, value: 150 },
        offsetTop: { configurable: true, value: 32 },
      });
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    const editorBounds = await editor.boundingBox();
    assert(editorBounds.y >= 32 && editorBounds.y + editorBounds.height <= 182);
    await saveScreen.tap();
    await page.evaluate(() => {
      delete window.visualViewport.height;
      delete window.visualViewport.offsetTop;
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.getByRole('button', { name, exact: true }).waitFor();
    await assertNoPageOverflow(page);

    const screensPath = deviceApi + '/screens';
    const screens = await (await context.request.get(screensPath)).json();
    const savedScreen = screens.find(screen => screen.name === name);
    assert(savedScreen);
    await generatePortrait(savedScreen);

    await page.reload();
    await page.getByRole('button', { name: 'Preview ' + name }).tap();
    const screenPreview = page.getByRole('dialog', { name: 'Preview: ' + name });
    const image = screenPreview.getByRole('img');
    await image.evaluate(image => image.decode());
    assert(await image.evaluate(image => image.getBoundingClientRect().bottom <= image.parentElement.getBoundingClientRect().bottom + 1));
    const replaceLink = screenPreview.getByRole('button', { name: 'Replace image link' });
    await assertInViewport(replaceLink);
    await replaceLink.tap();
    const replaceDialog = page.getByRole('alertdialog', { name: 'Replace image link' });
    await replaceDialog.getByRole('button', { name: 'Cancel' }).tap();
    await screenPreview.getByRole('button', { name: 'Close preview' }).tap();

    await page.getByRole('tab', { name: 'Hardware' }).tap();
    await page.getByRole('button', { name: 'Flash', exact: true }).tap();
    await page.getByRole('dialog', { name: 'Flash & Pair' }).getByRole('button', { name: 'Close', exact: true }).tap();
    await assertNoPageOverflow(page);
    await page.getByRole('tab', { name: 'History' }).tap();
    const historyRow = page.getByRole('list', { name: 'Device history' }).getByRole('listitem').first();
    await historyRow.locator('summary').tap();
    await historyRow.getByRole('button', { name: name + ' · PNG' }).tap();
    const archive = page.getByRole('dialog', { name: 'Preview: ' + name });
    await assertInViewport(archive.getByRole('link', { name: 'Open Original PNG' }));
    await archive.getByRole('button', { name: 'Close preview' }).tap();
    await assertNoPageOverflow(page);
    await page.getByRole('tab', { name: 'Settings' }).tap();
    const font = page.getByRole('combobox', { name: 'Default font' });
    await font.tap();
    await page.getByRole('option', { name: 'Custom font…' }).tap();
    await page.getByLabel('Custom font family').waitFor();
    await assertNoPageOverflow(page);

    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Devices' }).tap();
    await page.waitForURL('**/devices');
    await navigate('Sources');
    await page.setViewportSize(portrait);
    await page.getByRole('button', { name: 'Add Source' }).first().tap();
    const sourceDialog = page.getByRole('dialog', { name: 'Add Source' });
    await sourceDialog.getByLabel('Source Name').tap();
    await sourceDialog.getByLabel('Source Name').fill('Mobile clock');
    await sourceDialog.getByLabel('Provider Type').selectOption('system_time');
    await sourceDialog.getByRole('button', { name: 'Create Source' }).tap();
    await sourceDialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Delete source: Mobile clock' }).tap();
    await page.getByRole('alertdialog', { name: 'Delete source' }).getByRole('button', { name: 'Cancel' }).tap();
    await assertNoPageOverflow(page);
    await navigate('Settings');
    const section = page.getByRole('combobox', { name: 'Settings section' });
    await section.selectOption('providers');
    await page.getByRole('heading', { name: 'Provider Plugins' }).waitFor();
    await page.setViewportSize(landscape);
    await section.selectOption('templates');
    await page.getByRole('heading', { name: 'Template Plugins' }).waitFor();
    await assertNoPageOverflow(page);
    await section.selectOption('about');
    await page.getByRole('heading', { name: 'About Inkstack' }).waitFor();
    await section.selectOption('general');
    await page.getByRole('button', { name: 'Save Settings' }).tap();
    await page.getByText('Saved', { exact: true }).waitFor();
  });
}
