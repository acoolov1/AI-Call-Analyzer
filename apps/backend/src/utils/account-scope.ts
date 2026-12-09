import type { Request } from 'express';
import { User } from '../core/models/User.js';

/**
 * The account the request acts on. `authenticate` has already resolved and checked it: a
 * member's requested (or default) account, or the account platform staff opened.
 */
export async function resolveTargetAccountId(req: Request): Promise<string | null> {
  return req.user?.accountId || null;
}

/**
 * The user whose own data (profile, timezone) the request reads or edits: the signed-in
 * member, or, for platform staff inside an account, that account's preferred member.
 */
export async function resolveTargetUserId(req: Request): Promise<string | null> {
  if (!req.user?.isPlatformStaff || !req.user.accountId) {
    return req.user?.id || null;
  }
  return (await User.getPreferredUserIdByAccountId(req.user.accountId)) || req.user.id;
}
