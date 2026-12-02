import session from 'express-session';
import { randomBytes } from 'node:crypto';
import SqliteStore from 'better-sqlite3-session-store';
import { getDb } from '../db/db.js';
import { getUserSessionVersion } from '../db/repos/usersRepo.js';
import type { Request, RequestHandler } from 'express';
import type { User } from '../types.js';

const SIGNING_KEY_SETTING = 'auth.sessionSigningKey';

function getSessionSigningKey(db: ReturnType<typeof getDb>): string {
  return db.transaction(() => {
    const stored = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(SIGNING_KEY_SETTING) as
      | { value_json: string }
      | undefined;
    if (!stored) {
      const key = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
        .run(SIGNING_KEY_SETTING, JSON.stringify(key));
      return key;
    }

    let key: unknown;
    try {
      key = JSON.parse(stored.value_json);
    } catch {
      throw new Error('Stored session signing key is invalid');
    }
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) {
      throw new Error('Stored session signing key is invalid');
    }
    return key;
  }).immediate();
}

let sessionMiddleware: ReturnType<typeof session> | null = null;

export function initializeSessionMiddleware(): ReturnType<typeof session> {
  if (sessionMiddleware) {
    return sessionMiddleware;
  }

  const db = getDb();
  const secret = getSessionSigningKey(db);
  const SqliteSessionStore = SqliteStore(session);

  sessionMiddleware = session({
    store: new SqliteSessionStore({
      client: db,
      expired: {
        clear: true,
        intervalMs: 900000, // 15 minutes
      },
    }),
    secret,
    name: 'inkstack.rebuild.sid',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: false, // Allow HTTP for local network access
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    },
  });

  return sessionMiddleware;
}

export const invalidateStaleSession: RequestHandler = (req, _res, next) => {
  const user = req.session.user;
  // Sessions from before the migration belong to the original version.
  if (user && (user.sessionVersion ?? 0) !== getUserSessionVersion(user.userId)) {
    delete req.session.user;
  }
  next();
};

export async function startUserSession(req: Request, user: User): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    req.session.regenerate(error => error ? reject(error) : resolve());
  });
  req.session.user = { userId: user.id, username: user.username, sessionVersion: user.sessionVersion };
}
