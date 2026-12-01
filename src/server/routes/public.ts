import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { getScreenByPublicToken } from '../../db/repos/screensRepo.js';
import { getOutputPath } from '../../storage/paths.js';

export const publicRouter = Router();
const publicImageLimit = rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: 'draft-7', legacyHeaders: false });

publicRouter.get<{ token: string }>('/:token.png', publicImageLimit, (req, res, next) => {
  const screen = getScreenByPublicToken(req.params.token);
  if (!screen) {
    res.sendStatus(404);
    return;
  }

  res.sendFile(getOutputPath(screen.deviceId, screen.id), {
    cacheControl: false,
    headers: { 'Cache-Control': 'private, no-cache' },
  }, error => {
    if (!error) return;
    if ('status' in error && error.status === 404 && !res.headersSent) {
      res.sendStatus(404);
      return;
    }
    next(error);
  });
});
