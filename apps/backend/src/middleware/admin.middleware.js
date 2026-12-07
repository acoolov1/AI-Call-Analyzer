import { User } from '../core/models/User.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';

/**
 * Middleware to require Super Admin role.
 */
export async function requireSuperAdmin(req, res, next) {
  try {
    if (!req.user || !req.user.id) {
      throw new UnauthorizedError('Authentication required');
    }

    const role = req.user.role || (await User.getAuthContext(req.user.id))?.role;
    if (role !== 'super_admin') {
      logger.warn({ userId: req.user.id, role }, 'Non-super-admin user attempted to access super-admin endpoint');
      throw new ForbiddenError('Super Admin access required');
    }

    req.user.role = 'super_admin';
    req.user.isAdmin = true;
    req.user.canUseApp = true;
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Middleware to optionally attach role/capabilities.
 */
export async function optionalAdmin(req, res, next) {
  try {
    if (req.user && req.user.id) {
      const authContext = await User.getAuthContext(req.user.id);
      if (authContext) {
        req.user.role = authContext.role;
        req.user.isAdmin = authContext.isAdmin;
        req.user.canUseApp = authContext.canUseApp;
      }
    }
    next();
  } catch (error) {
    logger.error({ error: error.message, userId: req.user?.id }, 'Error attaching user auth context');
    next();
  }
}
