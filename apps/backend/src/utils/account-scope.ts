import type { Request } from 'express';
import { ForbiddenError } from './errors.ts';
import { logger } from './logger.ts';
import { isPlatformRole } from './roles.ts';
import { User } from '../core/models/User.js';
export async function resolveTargetAccountId(
  req: Request,
  { allowAdminOverride = true }: { allowAdminOverride?: boolean } = {}
): Promise<string | null> {
  if (!allowAdminOverride || !isPlatformRole(req.user?.role)) {
    // Account members act in their active account only: their role and overrides come from
    // it, so another account must be switched to first.
    const activeAccountId = req.user?.accountId || null;
    const requestedAccountId = String(req.query?.accountId || req.body?.accountId || '').trim() || null;
    if (requestedAccountId && requestedAccountId !== activeAccountId) {
      throw new ForbiddenError('Switch to that account first');
    }
    return activeAccountId;
  }

  const requestedAccountId = String(req.query?.accountId || '').trim() || null;
  if (requestedAccountId) {
    logger.info({ adminId: req.user?.id, targetAccountId: requestedAccountId }, 'Admin accessing account-scoped resource');
    return requestedAccountId;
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

  const preferredUserId = await User.getPreferredUserIdByAccountId(requestedAccountId);
  return preferredUserId || req.user?.id || null;
}
