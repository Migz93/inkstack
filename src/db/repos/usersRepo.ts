import { getDb } from '../db.js';
import type { User } from '../../types.js';

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  session_version: number;
  created_at: string;
}

function rowToUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    sessionVersion: row.session_version,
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
    sessionVersion: 0,
    createdAt: now,
  };
}

export function getUserSessionVersion(userId: number): number | undefined {
  const row = getDb().prepare('SELECT session_version FROM users WHERE id = ?').get(userId) as
    { session_version: number } | undefined;
  return row?.session_version;
}

export function updateUserPassword(user: User, passwordHash: string): boolean {
  return getDb().prepare(`UPDATE users SET password_hash = ?, session_version = session_version + 1
    WHERE id = ? AND session_version = ?`).run(passwordHash, user.id, user.sessionVersion).changes === 1;
}
