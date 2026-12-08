/**
 * Adds the console's managed account (?accountId=) to an API path. Without one, the
 * request acts on the signed-in user's own account.
 */
export function buildApiUrl(path: string, scope?: { accountId?: string | null } | null): string {
  if (!scope?.accountId) {
    return path
  }

  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}accountId=${encodeURIComponent(scope.accountId)}`
}

