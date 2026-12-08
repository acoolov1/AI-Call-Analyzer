import type { User } from '@wisecall/types';

/**
 * Check if user is Super Admin
 */
export function isSuperAdmin(user: User | null | undefined): boolean {
  return user?.role === 'super_admin';
}

/**
 * Check if user is an admin (admin or super_admin)
 */
export function isAdmin(user: User | null | undefined): boolean {
  return user?.role === 'admin' || user?.role === 'super_admin' || user?.isAdmin === true;
}

export function canUseApp(user: User | null | undefined): boolean {
  // Default to true for older rows until migration is applied everywhere
  return user?.canUseApp !== false;
}
