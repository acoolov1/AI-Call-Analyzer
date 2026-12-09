/** Roles that operate the platform (console) rather than belong to a customer account. */
export const PLATFORM_ROLES: ReadonlySet<string> = new Set(['super_admin', 'admin']);

/** Roles a person holds inside one customer account (user_account_memberships.role). */
export const ACCOUNT_ROLES: readonly string[] = ['account_owner', 'account_admin', 'user'];

/** Every role that has a permission grant set (role_permissions.role). */
export const ALL_ROLES: readonly string[] = [...PLATFORM_ROLES, ...ACCOUNT_ROLES];

export function isPlatformRole(role: unknown): boolean {
  return typeof role === 'string' && PLATFORM_ROLES.has(role);
}
