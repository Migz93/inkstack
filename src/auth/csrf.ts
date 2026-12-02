import { csrfSync } from 'csrf-sync';

const csrf = csrfSync({
  getTokenFromRequest: req => req.get('X-CSRF-Token') ?? '',
});

export const { csrfSynchronisedProtection, generateToken } = csrf;
export const invalidCsrfTokenError: Error = csrf.invalidCsrfTokenError;
