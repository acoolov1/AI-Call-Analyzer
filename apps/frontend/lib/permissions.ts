import type { User } from '@wisecall/types';

/**
 * Check if user is Super Admin
 */
export function isSuperAdmin(user: User | null | undefined): boolean {
  return user?.platformRole === 'super_admin';
}

/**
 * Check if user is an admin (admin or super_admin)
 */
export function isAdmin(user: User | null | undefined): boolean {
  return Boolean(user?.platformRole);
}

/** May work in the account the user is currently in (platform staff always may). */
export function canUseApp(user: User | null | undefined): boolean {
  return user?.canUseApp === true;
}
