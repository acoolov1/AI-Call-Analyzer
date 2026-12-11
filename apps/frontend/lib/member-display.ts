import type { AccountMember, User } from '@wisecall/types'
import { isAdmin } from '@/lib/permissions'

const ROLE_LABELS: Record<string, string> = {
  account_owner: 'Owner',
  account_admin: 'Admin',
  user: 'User',
}

export function formatRole(role: string) {
  return ROLE_LABELS[role] || role
}

/** Members without portal access get a placeholder address that should never be shown. */
export function getDisplayEmail(value: string) {
  const email = String(value || '').trim()
  return email.toLowerCase().endsWith('@portal-disabled.wisecall.invalid') ? '' : email
}

export function formatMemberName(member: { firstName?: string | null; lastName?: string | null; email: string }) {
  return [member.firstName, member.lastName].filter(Boolean).join(' ') || getDisplayEmail(member.email) || 'No portal email'
}

/**
 * Name, email and timezone belong to the person. When they are also in other accounts, only
 * they or platform staff can change them (the API enforces the same).
 */
export function isIdentityLocked(member: AccountMember | null, viewer: User | null | undefined) {
  if (!member?.belongsToOtherAccounts) return false
  return !isAdmin(viewer) && member.id !== viewer?.id
}
