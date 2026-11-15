import { hasUsers, createUser } from '../db/repos/usersRepo.js';
import { hashPassword } from './password.js';

export function needsSetup(): boolean {
  return !hasUsers();
}

export interface SetupInput {
  username: string;
  password: string;
}

export async function performSetup(input: SetupInput): Promise<{ success: boolean; error?: string }> {
  // Validate input
  if (typeof input.username !== 'string' || input.username.trim().length < 3) {
    return { success: false, error: 'Username must be at least 3 characters' };
  }

  if (typeof input.password !== 'string' || input.password.length < 8) {
    return { success: false, error: 'Password must be at least 8 characters' };
  }

  // Check if setup already done
  if (!needsSetup()) {
    return { success: false, error: 'Setup has already been completed' };
  }

  try {
    const passwordHash = await hashPassword(input.password);
    // Password hashing is asynchronous. Recheck before the synchronous insert.
    if (!needsSetup()) return { success: false, error: 'Setup has already been completed' };
    createUser(input.username.trim().toLowerCase(), passwordHash);
    return { success: true };
  } catch (err) {
    console.error('Setup failed:', err);
    return { success: false, error: 'Failed to create user' };
  }
}
