import { createRequire } from 'node:module';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'path';
import { initializeSessionMiddleware, invalidateStaleSession } from '../auth/sessions.js';
import { invalidCsrfTokenError } from '../auth/csrf.js';
import { publicRouter } from './routes/public.js';
import { authRouter } from './routes/auth.js';
import { apiRouter } from './routes/api.js';
import { firmwareRouter } from './routes/hardware.js';
import { needsSetup } from '../auth/setupWizard.js';
import { UI_DIST_DIR } from '../storage/paths.js';
import { existsSync } from 'fs';

const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

export function createServer(): express.Application {
  const app = express();

  // Security middleware
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        upgradeInsecureRequests: null, // Direct HTTP remains supported on trusted networks.
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  // Browser writes must come from the UI origin. Boards and other JSON clients may omit Origin.
  app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      next();
      return;
    }
    const origin = req.get('Origin');
    const host = req.get('Host');
    if (req.get('Sec-Fetch-Site') === 'cross-site' ||
        (origin && (!host || (origin !== 'http://' + host && origin !== 'https://' + host)))) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed' });
      return;
    }
    if (req.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      res.status(415).json({ error: 'Use Content-Type: application/json' });
      return;
    }
    next();
  });
  const rejectInvalidJson: ErrorRequestHandler = (error, _req, res, next) => {
    const status = error.status;
    if (!Number.isInteger(status) || status < 400 || status >= 500) return next(error);
    res.status(status).json({ error: status === 413 ? 'Request body is too large' : 'Invalid JSON request body' });
  };
  app.use(express.json());
  app.use(rejectInvalidJson);
  app.use((req, _res, next) => {
    // Express 5 leaves the body undefined when there is no payload.
    req.body ??= {};
    next();
  });

  // Sessions (initialized after database is ready)
  app.use(initializeSessionMiddleware(), invalidateStaleSession);

  // Public routes (no auth required)
  app.use('/images', publicRouter);


  app.use('/health', (req, res) => {
    res.json({
      status: 'ok',
      version,
      timestamp: new Date().toISOString(),
    });
  });

  // Auth routes
  app.use('/auth', authRouter);

  // API routes (auth required)
  app.use('/api/firmware/v1', firmwareRouter);
  app.use('/api', apiRouter);

  // Serve static UI files
  if (existsSync(UI_DIST_DIR)) {
    app.use(express.static(UI_DIST_DIR));

    const pageRequestLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false });
    // SPA fallback - serve index.html for all non-API routes
    app.get('/{*path}', pageRequestLimit, (req, res, next) => {
      // Skip API, screen, and auth routes
      if (req.path.startsWith('/api') || req.path.startsWith('/images') || req.path.startsWith('/auth') || req.path.startsWith('/health')) {
        return next();
      }

      // Check if setup is needed
      if (needsSetup() && !req.path.startsWith('/setup')) {
        return res.redirect('/setup');
      }

      res.sendFile(path.join(UI_DIST_DIR, 'index.html'));
    });
  } else {
    // No UI built - serve basic status page
    app.get('/', (req, res) => {
      if (needsSetup()) {
        res.redirect('/auth/setup-status');
      } else {
        res.json({
          message: 'InkStack API is running',
          ui: 'UI not built. Run npm run build:ui to build the frontend.',
        });
      }
    });
  }

  // Error handler
  app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err === invalidCsrfTokenError) {
      res.status(403).json({ error: 'Your session verification expired. Refresh and try again.' });
      return;
    }
    console.error('Server error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
