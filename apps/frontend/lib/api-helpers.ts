/**
 * Helper to build API URL with optional scope query parameters for admin access
 */
export function buildApiUrl(
  path: string,
  scope?:
    | string
    | null
    | {
        userId?: string | null
        accountId?: string | null
      }
): string {
  if (!scope) {
    return path;
  }

  const params = new URLSearchParams()
  if (typeof scope === 'string') {
    params.set('userId', scope)
  } else {
    if (scope.userId) params.set('userId', scope.userId)
    if (scope.accountId) params.set('accountId', scope.accountId)
  }

  const encoded = params.toString()
  if (!encoded) {
    return path
  }

  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}${encoded}`
}

