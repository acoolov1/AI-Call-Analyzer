import { ForbiddenError } from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';

/** Require the Super Admin platform role (runs after authenticate). */
export function requireSuperAdmin(req, res, next) {
  if (req.user?.role !== 'super_admin') {
    logger.warn({ userId: req.user?.id, role: req.user?.role }, 'Non-super-admin user attempted to access super-admin endpoint');
    return next(new ForbiddenError('Super Admin access required'));
  }
  next();
}
