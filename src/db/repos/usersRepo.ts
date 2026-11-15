import { getDb } from '../db.js';
import type { User } from '../../types.js';

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  created_at: string;
}

function rowToUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}

export function getUserCount(): number {
  const db = getDb();
  const result = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  return result.count;
}

export function hasUsers(): boolean {
  return getUserCount() > 0;
}

export function getUserByUsername(username: string): User | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as
    | UserRow
    | undefined;

  return row ? rowToUser(row) : null;
}

export function getUserById(id: number): User | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;

  return row ? rowToUser(row) : null;
}

export function createUser(username: string, passwordHash: string): User {
  const db = getDb();
  const now = new Date().toISOString();

  const result = db
    .prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)')
    .run(username, passwordHash, now);

  return {
    id: result.lastInsertRowid as number,
    username,
    passwordHash,
    createdAt: now,
  };
}

export function updateUserPassword(userId: number, passwordHash: string): void {
  const db = getDb();
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
}
