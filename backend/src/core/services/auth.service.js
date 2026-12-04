import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { config } from '../../config/env.js';
import { query } from '../../config/database.js';
import { User } from '../models/User.js';
import { BadRequestError, UnauthorizedError } from '../../utils/errors.js';

// -----------------------------------------------------------------------------------------
// Self-hosted authentication (replaces Supabase Auth / GoTrue).
//
//   * Passwords are bcrypt-hashed. Existing hashes were migrated verbatim from
//     auth.users.encrypted_password (also bcrypt $2a$), so current passwords keep working.
//   * Sessions are stateless signed JWTs (HS256, config.jwt.secret). The backend both issues
//     (login) and verifies (auth.middleware) them, which closes the old "base64 payload,
//     no signature check" gap.
//   * Password resets use single-use, expiring tokens stored hashed in password_reset_tokens.
// -----------------------------------------------------------------------------------------

const BCRYPT_COST = 10; // matches the migrated Supabase hashes ($2a$10$)
const TOKEN_TTL = '7d'; // session JWT lifetime
const RESET_TTL_MS = 60 * 60 * 1000; // password-reset token: 1 hour

export async function hashPassword(plain) {
  const password = String(plain || '');
  if (password.length < 8) {
    throw new BadRequestError('Password must be at least 8 characters');
  }
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(plain, hash) {
  if (!hash) return false;
  return bcrypt.compare(String(plain || ''), hash);
}

export function signSessionToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email },
    config.jwt.secret,
    { expiresIn: TOKEN_TTL }
  );
}

export function verifySessionToken(token) {
  return jwt.verify(token, config.jwt.secret);
}

/**
 * Validate email + password and return { user, token }. Mirrors what the frontend needs from
 * NextAuth's authorize(): a minimal user plus the signed session token.
 */
export async function login(email, password) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    throw new BadRequestError('Email and password are required');
  }

  const row = await User.findAuthByEmail(normalizedEmail);
  // Uniform failure to avoid leaking which emails exist.
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new UnauthorizedError('Invalid email or password');
  }
  if (row.can_use_app === false) {
    throw new UnauthorizedError('App access is disabled for this user');
  }
  if ((row.status || 'active') !== 'active') {
    throw new UnauthorizedError('This account is inactive');
  }
  // Account-level lockout: a deactivated account (accounts.status !== 'active') blocks login
  // entirely for its tenant users. Super admins are exempt. This keys off the same status
  // flag the admin "Deactivate/Reactivate Account" action toggles, so reactivating an
  // account instantly restores login with no extra state to clean up.
  const accountActive = !row.account_status || row.account_status === 'active';
  if (row.role !== 'super_admin' && !accountActive) {
    throw new UnauthorizedError('This account has been deactivated. Contact support to restore access.');
  }

  const fullName = [row.first_name, row.last_name].filter(Boolean).join(' ').trim();
  const user = {
    id: row.id,
    email: row.email,
    name: fullName || row.email.split('@')[0],
  };
  return { user, token: signSessionToken(user) };
}

function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Create a single-use password-reset token for a user id. Returns the RAW token (to embed in
 * the emailed link); only its sha256 hash is stored.
 */
export async function createPasswordResetToken(userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);
  await query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt]
  );
  return rawToken;
}

/**
 * Consume a reset token and set the new password. Validates existence, expiry, single-use.
 */
export async function consumePasswordResetToken(rawToken, newPassword) {
  const token = String(rawToken || '').trim();
  if (!token) throw new BadRequestError('Reset token is required');
  const tokenHash = hashResetToken(token);

  const res = await query(
    `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = $1`,
    [tokenHash]
  );
  const row = res.rows[0];
  if (!row || row.used_at || new Date(row.expires_at) < new Date()) {
    throw new BadRequestError('This reset link is invalid or has expired');
  }

  const passwordHash = await hashPassword(newPassword);
  await User.setPasswordHash(row.user_id, passwordHash);
  await query(`UPDATE password_reset_tokens SET used_at = now() WHERE id = $1`, [row.id]);
  return { userId: row.user_id };
}
