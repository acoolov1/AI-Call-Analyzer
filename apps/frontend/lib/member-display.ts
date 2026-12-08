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
