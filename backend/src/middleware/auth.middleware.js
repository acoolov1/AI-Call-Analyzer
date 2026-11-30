import { UnauthorizedError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { User } from '../core/models/User.js';
import { verifySessionToken } from '../core/services/auth.service.js';

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('No token provided');
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    // Verify the signed session JWT issued by our own /auth/login (HS256, config.jwt.secret).
    // This replaces the previous unsafe "base64-decode the payload without checking the
    // signature" behaviour from when NextAuth talked to Supabase Auth.
    try {
      let payload;
      try {
        payload = verifySessionToken(token);
      } catch (verifyErr) {
        throw new UnauthorizedError('Invalid or expired token');
      }

      const userId = payload.id || payload.sub || payload.user_id || payload.userId;

      if (!userId) {
        throw new UnauthorizedError('No user ID in token');
      }
      
      // Fetch role + capability flags from database
      const authContext = await User.getAuthContext(userId);

      // If the DB row hasn't been created yet (e.g. trigger lag), default to a safe baseline.
      req.user = authContext || {
        id: userId,
        role: 'user',
        isAdmin: false,
        canUseApp: false,
      };
    } catch (err) {
      logger.warn({ error: err.message }, 'Token decode/parse failed');
      throw new UnauthorizedError('Invalid token: ' + err.message);
    }

    next();
  } catch (error) {
    logger.warn({ error: error.message }, 'Authentication error');
    next(error);
  }
}

// Optional: Extract user from session (if using session-based auth)
export function optionalAuth(req, res, next) {
  try {
    authenticate(req, res, () => {
      // If auth fails, continue without user
      next();
    });
  } catch (error) {
    // Continue without authentication
    next();
  }
}

