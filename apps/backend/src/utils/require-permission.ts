import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError } from './errors.ts';
import { Permission } from '../core/models/Permission.js';

/**
 * Check that the authenticated user has a specific permission.
 * Super admins always pass. For everyone else the effective permission
 * set (role defaults + user overrides) is looked up from the database.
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

  const effective = await Permission.getEffectivePermissions(req.user.id, req.user.role);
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
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await requirePermission(req, permissionKey);
      next();
    } catch (error) {
      next(error);
    }
  };
}
