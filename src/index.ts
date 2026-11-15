import { createServer } from './server/server.js';
import { initializeDatabase, runMigrations } from './db/db.js';
import { initializeScheduler, stopScheduler } from './scheduler/scheduler.js';
import { discoverPlugins } from './plugins/discover.js';
import { ensureDirectories } from './storage/paths.js';
import { getSettings } from './db/repos/settingsRepo.js';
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

  // Discover plugins (providers and templates)
  console.log('🔌 Discovering plugins...');
  await discoverPlugins();

  // Initialize Playwright
  console.log('🎭 Initializing Playwright...');
  await initializePlaywright();

  // Create and start server
  const app = createServer();

  const server = app.listen(PORT, () => {
    const address = server.address();
    if (address && typeof address !== 'string') console.log('InkStack running on port ' + address.port);
  });

  // Initialize scheduler
  const settings = getSettings();
  if (settings.generateOnStartup) {
    console.log('⏰ Generate on startup enabled, will trigger after scheduler init...');
  }
  initializeScheduler();

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\n🛑 Shutting down InkStack...');
    stopScheduler();
    server.close();
    await shutdownPlaywright();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('❌ Failed to start InkStack:', err);
  process.exit(1);
});
