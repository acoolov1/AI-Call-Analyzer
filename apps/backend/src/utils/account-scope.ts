import type { Request } from 'express';
import { ForbiddenError } from './errors.ts';
import { logger } from './logger.ts';
import { isValidUuid } from './uuid.ts';
import { isPlatformRole } from './roles.ts';
import { User } from '../core/models/User.js';
import { UserAccountMembership } from '../core/models/UserAccountMembership.js';

async function resolveAccountIdFromRequestedUserId(requestedUserId: string): Promise<string | null> {
  const ctx = await User.getAuthContext(requestedUserId);
  return ctx?.accountId || null;
}

export async function resolveTargetAccountId(
  req: Request,
  { allowAdminOverride = true }: { allowAdminOverride?: boolean } = {}
): Promise<string | null> {
  if (!allowAdminOverride || !isPlatformRole(req.user?.role)) {
    const requestedAccountId = String(req.query?.accountId || req.body?.accountId || '').trim() || null;
    if (!requestedAccountId) {
      return req.user?.accountId || null;
    }

    const membership = await UserAccountMembership.findByUserAndAccount(req.user?.id, requestedAccountId);
    if (!membership) {
      throw new ForbiddenError('You do not have access to that account');
    }
    return requestedAccountId;
  }

  const requestedAccountId = String(req.query?.accountId || '').trim() || null;
  if (requestedAccountId) {
    logger.info({ adminId: req.user?.id, targetAccountId: requestedAccountId }, 'Admin accessing account-scoped resource');
    return requestedAccountId;
  }

  // Only treat the userId as a real selection when it is a valid UUID. The admin UI sends
  // an "account:<accountId>" sentinel when no specific user is selected, which is not a user id.
  const requestedUserId = String(req.query?.userId || '').trim() || null;
  if (requestedUserId && isValidUuid(requestedUserId)) {
    const accountId = await resolveAccountIdFromRequestedUserId(requestedUserId);
    logger.info(
      { adminId: req.user?.id, targetUserId: requestedUserId, targetAccountId: accountId },
      'Admin resolved account from selected user'
    );
    return accountId;
  }

  return req.user?.accountId || null;
}

export async function resolveTargetUserId(
  req: Request,
  { allowAdminOverride = true }: { allowAdminOverride?: boolean } = {}
): Promise<string | null> {
  if (!allowAdminOverride || !isPlatformRole(req.user?.role)) {
    return req.user?.id || null;
  }

  const requestedAccountId = await resolveTargetAccountId(req, { allowAdminOverride });
  if (!requestedAccountId) {
    return req.user?.id || null;
  }

  // Ignore non-UUID sentinels (e.g. "account:<accountId>" when no specific user is selected).
  const requestedUserId = String(req.query?.userId || '').trim() || null;
  if (requestedUserId && isValidUuid(requestedUserId)) {
    const ctx = await User.getAuthContext(requestedUserId);
    if (ctx?.accountId === requestedAccountId) {
      return requestedUserId;
    }
  }

  const preferredUserId = await User.getPreferredUserIdByAccountId(requestedAccountId);
  return preferredUserId || req.user?.id || null;
}
