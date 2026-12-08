import { createServer } from './server/server.js';
import { closeDatabase, initializeDatabase, runMigrations } from './db/db.js';
import { startImageScheduler, stopImageScheduler, waitForImageScheduler } from './ai/imageScheduler.js';
import { settleInterruptedImages } from './ai/imageState.js';
import { removeInterruptedArchiveWrites } from './ai/imageArchive.js';
import { initializeScheduler, stopScheduler } from './scheduler/scheduler.js';
import { discoverPlugins } from './plugins/discover.js';
import { ensureDirectories } from './storage/paths.js';
import { upgradeSourceCredentials } from './storage/sourceSecrets.js';
import { failInterruptedRuns } from './db/repos/runsRepo.js';
import { waitForManualJobs } from './generation/manualJobs.js';
import { waitForDeviceQueue } from './generation/generateDevice.js';
import { initializePlaywright, shutdownPlaywright } from './render/playwright.js';

const PORT = parseInt(process.env.PORT || '9305', 10);

async function main() {
  console.log('🖼️  InkStack starting...');

  // Ensure required directories exist
  await ensureDirectories();

  // Initialize database and run migrations
  console.log('📦 Initializing database...');
  initializeDatabase();
  runMigrations();
  failInterruptedRuns();
  settleInterruptedImages();
  await removeInterruptedArchiveWrites();

  // Discover plugins (providers and templates)
  console.log('🔌 Discovering plugins...');
  await discoverPlugins();
  upgradeSourceCredentials();

  // Initialize Playwright
  console.log('🎭 Initializing Playwright...');
  await initializePlaywright();

  // Create and start server
  const app = createServer();

  const server = app.listen(PORT, () => {
    const address = server.address();
    if (address && typeof address !== 'string') console.log('InkStack running on port ' + address.port);
  });

  initializeScheduler();
  startImageScheduler();

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    stopScheduler();
    stopImageScheduler();
    const forceExit = setTimeout(() => process.exit(1), 8_000);
    forceExit.unref();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await Promise.all([waitForManualJobs(), waitForImageScheduler()]);
    await waitForDeviceQueue();
    await shutdownPlaywright();
    closeDatabase();
    clearTimeout(forceExit);
    process.exit(0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('❌ Failed to start InkStack:', err);
  process.exit(1);
});
