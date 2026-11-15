import session from 'express-session';
import { randomBytes } from 'crypto';
import SqliteStore from 'better-sqlite3-session-store';
import { getDb } from '../db/db.js';

const SESSION_SECRET = randomBytes(32).toString('hex');

let sessionMiddleware: ReturnType<typeof session> | null = null;

export function initializeSessionMiddleware(): ReturnType<typeof session> {
  if (sessionMiddleware) {
    return sessionMiddleware;
  }

  const SqliteSessionStore = SqliteStore(session);

  sessionMiddleware = session({
    store: new SqliteSessionStore({
      client: getDb(),
      expired: {
        clear: true,
        intervalMs: 900000, // 15 minutes
      },
    }),
    secret: SESSION_SECRET,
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

export function isAuthenticated(
  req: { session?: { user?: { userId: number; username: string } } }
): boolean {
  return !!req.session?.user?.userId;
}
