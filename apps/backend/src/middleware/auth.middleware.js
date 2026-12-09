import { ForbiddenError, UnauthorizedError } from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';
import { User } from '../core/models/User.js';
import { UserAccountMembership } from '../core/models/UserAccountMembership.js';
import { verifySessionToken } from '../core/services/auth.service.js';

/** The session no longer grants access (expired, user deleted or deactivated): sign in again. */
export const SESSION_INVALID = 'SESSION_INVALID';
/** The person can't work in the requested account (not a member, deactivated, no app access). */
export const ACCOUNT_ACCESS_DENIED = 'ACCOUNT_ACCESS_DENIED';

/**
 * Authenticate the request and settle which account it acts on.
 *
 * Every request re-reads the user and their memberships, so deleting or deactivating someone
 * (person-wide, in one account, or the whole account) takes effect on their next request
 * instead of when their token expires.
 *
 * The account comes from `?accountId=`; without one, a member works in their default
 * account. Platform staff may name any account. Sets req.user = { id, email, role,
 * isPlatformStaff, accountId, siteId }, where role is the platform role or the member's role
 * in that account.
 */
export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('No token provided', SESSION_INVALID);
    }

    let payload;
    try {
      payload = verifySessionToken(authHeader.substring(7));
    } catch {
      throw new UnauthorizedError('Invalid or expired token', SESSION_INVALID);
    }

    const identity = await User.findIdentity(payload.id);
    if (!identity) {
      throw new UnauthorizedError('This user no longer exists', SESSION_INVALID);
    }
    if (identity.status !== 'active') {
      throw new UnauthorizedError('This user has been deactivated', SESSION_INVALID);
    }

    const requestedAccountId = String(req.query?.accountId || '').trim() || null;

    if (identity.platformRole) {
      if (requestedAccountId) {
        logger.info({ adminId: identity.id, targetAccountId: requestedAccountId }, 'Admin accessing account-scoped resource');
      }
      req.user = {
        id: identity.id,
        email: identity.email,
        role: identity.platformRole,
        isPlatformStaff: true,
        accountId: requestedAccountId,
        siteId: null,
      };
      return next();
    }

    const memberships = await UserAccountMembership.listByUserId(identity.id);
    const membership = UserAccountMembership.pickActive(memberships, requestedAccountId);
    const blockReason = UserAccountMembership.blockReason(membership);
    if (blockReason) {
      throw new ForbiddenError(blockReason, ACCOUNT_ACCESS_DENIED);
    }

    req.user = {
      id: identity.id,
      email: identity.email,
      role: membership.role,
      isPlatformStaff: false,
      accountId: membership.accountId,
      siteId: membership.siteId,
    };
    next();
  } catch (error) {
    logger.warn({ error: error.message, url: req.originalUrl }, 'Authentication rejected');
    next(error);
  }
}
