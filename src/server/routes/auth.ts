import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { csrfSynchronisedProtection, generateToken } from '../../auth/csrf.js';
import { startUserSession } from '../../auth/sessions.js';
import { getUserById, getUserByUsername, updateUserPassword } from '../../db/repos/usersRepo.js';
import { verifyPassword, hashPassword } from '../../auth/password.js';
import { needsSetup, performSetup } from '../../auth/setupWizard.js';

export const authRouter = Router();

const passwordRequestLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again later.' },
});

const tokenRequestLimit = rateLimit({
  windowMs: 60_000,
  limit: 180,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

authRouter.use(csrfSynchronisedProtection);

authRouter.get('/csrf-token', tokenRequestLimit, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ token: generateToken(req) });
});

// Check if setup is needed
authRouter.get('/setup-status', (req, res) => {
  res.json({ needsSetup: needsSetup() });
});

// Setup wizard endpoint
authRouter.post('/setup', passwordRequestLimit, async (req, res) => {
  if (!needsSetup()) {
    return res.status(400).json({ error: 'Setup already completed' });
  }

  const { username, password } = req.body;
  const result = await performSetup({ username, password });

  if (result.success) {
    res.json({ success: true });
  } else {
    res.status(400).json({ error: result.error });
  }
});

// Login
authRouter.post('/login', passwordRequestLimit, async (req, res) => {
  const { username, password } = req.body;

  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  const user = getUserByUsername(username.toLowerCase());
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const valid = await verifyPassword(user.passwordHash, password);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  await startUserSession(req, user);

  res.json({
    success: true,
    user: {
      id: user.id,
      username: user.username,
    },
  });
});

// Logout
authRouter.post('/logout', (req, res) => {
  req.session.destroy((err: Error | null) => {
    if (err) {
      return res.status(500).json({ error: 'Logout failed' });
    }
    res.clearCookie('inkstack.rebuild.sid');
    res.json({ success: true });
  });
});

// Get current user
authRouter.get('/me', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  res.json({
    user: {
      id: req.session.user.userId,
      username: req.session.user.username,
    },
  });
});

// Change password (authenticated)
authRouter.post('/change-password', passwordRequestLimit, async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const { currentPassword, newPassword } = req.body;

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current and new password required' });
  }

  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }

  const user = getUserById(req.session.user.userId);
  if (!user) {
    return res.status(401).json({ error: 'User not found' });
  }

  const valid = await verifyPassword(user.passwordHash, currentPassword);
  if (!valid) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }

  const newHash = await hashPassword(newPassword);
  if (!updateUserPassword(user, newHash)) {
    return res.status(409).json({ error: 'Password changed in another session. Sign in again.' });
  }
  await startUserSession(req, { ...user, sessionVersion: user.sessionVersion + 1 });

  res.json({ success: true });
});
