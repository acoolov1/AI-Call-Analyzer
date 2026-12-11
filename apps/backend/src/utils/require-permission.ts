import { isPermissionKey, isPlatformRole } from '@wisecall/types/catalog';
import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError } from './errors.ts';
import { Permission } from '../core/models/Permission.js';

/**
 * Permission keys for the request's user: platform staff get their role's grants; account
 * members get their role's grants plus their overrides in the active account.
 */
export async function computeEffectivePermissions(req: Request): Promise<string[]> {
  const role = req.user!.role;
  if (isPlatformRole(role)) return Permission.getEffectivePermissions(role);
  return Permission.getEffectivePermissions(role, { userId: req.user!.id, accountId: req.user!.accountId });
}

/**
 * Check that the authenticated user has a specific permission.
 * Super admins always pass. For everyone else the effective permission
 * set (role defaults + overrides in the active account) is looked up from the database.
 *
 * Usage inside a controller method:
 *   await requirePermission(req, 'extensions.view');
 */
export async function getRequestPermissions(req: Request): Promise<string[]> {
  if (!req.user?.id) {
    throw new ForbiddenError('Authentication required');
  }

  if (req.user.role === 'super_admin') {
    return ['*'];
  }

  if (Array.isArray(req._effectivePermissions)) {
    return req._effectivePermissions;
  }

  const effective = await computeEffectivePermissions(req);
  req._effectivePermissions = effective;
  return effective;
}

export async function hasPermission(req: Request, permissionKey: string): Promise<boolean> {
  const effective = await getRequestPermissions(req);
  return effective.includes('*') || effective.includes(permissionKey);
}

export async function requirePermission(req: Request, permissionKey: string): Promise<void> {
  const allowed = await hasPermission(req, permissionKey);
  if (!allowed) {
    throw new ForbiddenError('You do not have permission to perform this action');
  }
}

/**
 * Express middleware factory. Use on routes instead of requireSuperAdmin:
 *   router.get('/foo', requirePerm('module.view'), controller.foo);
 */
export function requirePerm(permissionKey: string) {
  if (!isPermissionKey(permissionKey)) {
    throw new Error(`Unknown permission "${permissionKey}": add it to the permission catalog in @wisecall/types.`);
  }
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await requirePermission(req, permissionKey);
      next();
    } catch (error) {
      next(error);
    }
  };
}
