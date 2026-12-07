import { UnauthorizedError, ForbiddenError } from '../utils/errors.ts';
import { User } from '../core/models/User.js';

/**
 * Require access to core app functionality (Dashboard/Calls/etc).
 * Super Admin always allowed.
 */
export async function requireAppAccess(req, res, next) {
  try {
    if (!req.user || !req.user.id) {
      throw new UnauthorizedError('Authentication required');
    }

    const authContext = (typeof req.user.canUseApp === 'boolean' && req.user.role)
      ? req.user
      : await User.getAuthContext(req.user.id);

    const isSuperAdmin = authContext?.role === 'super_admin';
    const hasAppAccess = authContext?.canUseApp !== false;
    const accountActive = authContext?.accountActive !== false;

    if (!isSuperAdmin && !accountActive) {
      throw new ForbiddenError('Account is inactive');
    }

    if (!isSuperAdmin && !hasAppAccess) {
      throw new ForbiddenError('App access required');
    }

    req.user.role = authContext?.role || req.user.role || 'user';
    req.user.isAdmin = authContext?.isAdmin === true;
    req.user.canUseApp = authContext?.canUseApp !== false;
    req.user.accountStatus = authContext?.accountStatus || null;
    next();
  } catch (error) {
    next(error);
  }
}

