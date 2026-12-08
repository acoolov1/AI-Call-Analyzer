/** Roles that operate the platform (console) rather than belong to a customer account. */
export const PLATFORM_ROLES: ReadonlySet<string> = new Set(['super_admin', 'admin']);

export function isPlatformRole(role: unknown): boolean {
  return typeof role === 'string' && PLATFORM_ROLES.has(role);
}
