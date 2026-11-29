import Database from 'better-sqlite3';
import { chmodSync, existsSync, readFileSync, readdirSync } from 'fs';
import path from 'path';
import { DB_PATH, MIGRATIONS_DIR } from '../storage/paths.js';

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized. Call initializeDatabase() first.');
  }
  return db;
}

export function initializeDatabase(): void {
  db = new Database(DB_PATH);
  chmodSync(DB_PATH, 0o600);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  console.log(`📦 Database initialized at ${DB_PATH}`);
}

export function runMigrations(): void {
  const database = getDb();

  // Create migrations table if not exists
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  // Get applied migrations
  const applied = new Set(
    (database
      .prepare('SELECT id FROM schema_migrations')
      .all() as Array<{ id: string }>)
      .map((row) => row.id)
  );

  // Find migration files
  if (!existsSync(MIGRATIONS_DIR)) {
    console.log('📦 No migrations directory found, skipping migrations');
    return;
  }

  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort();

  let appliedCount = 0;

  for (const file of migrationFiles) {
    const migrationId = file.replace('.sql', '');

    if (applied.has(migrationId)) {
      continue;
    }

    const filePath = path.join(MIGRATIONS_DIR, file);
    const sql = readFileSync(filePath, 'utf-8');

    try {
      database.transaction(() => {
        database.exec(sql);
        database
          .prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)')
          .run(migrationId, new Date().toISOString());
      })();
      appliedCount++;
      console.log(`✅ Applied migration: ${migrationId}`);
    } catch (err) {
      console.error(`❌ Failed to apply migration ${migrationId}:`, err);
      throw err;
    }
  }

  if (appliedCount > 0) {
    console.log(`📦 Applied ${appliedCount} migration(s)`);
  } else {
    console.log('📦 Database schema is up to date');
  }
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
  }
}
