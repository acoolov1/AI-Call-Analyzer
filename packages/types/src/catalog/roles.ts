/** Roles that operate the platform (console) rather than belong to a customer account. */
export const PLATFORM_ROLES = ['super_admin', 'admin'] as const

/** Roles a person holds inside one customer account (user_account_memberships.role). */
export const ACCOUNT_ROLES = ['account_owner', 'account_admin', 'user'] as const

/** Every role that has a permission grant set (role_permissions.role). */
export const ROLES = [...PLATFORM_ROLES, ...ACCOUNT_ROLES] as const

export type PlatformRole = (typeof PLATFORM_ROLES)[number]
export type AccountRole = (typeof ACCOUNT_ROLES)[number]
export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  account_owner: 'Account Owner',
  account_admin: 'Account Admin',
  user: 'User',
}

/** Shorter names used inside an account (member lists, the sidebar). */
export const ACCOUNT_ROLE_LABELS: Record<AccountRole, string> = {
  account_owner: 'Owner',
  account_admin: 'Admin',
  user: 'User',
}

export function isPlatformRole(role: unknown): role is PlatformRole {
  return (PLATFORM_ROLES as readonly unknown[]).includes(role)
}

export function isAccountRole(role: unknown): role is AccountRole {
  return (ACCOUNT_ROLES as readonly unknown[]).includes(role)
}
