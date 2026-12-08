'use client'

import { useMemo } from 'react'
import { useTenantAccountId } from '@/contexts/TenantScopeContext'

export type AdminScope = {
  userId?: string | null
  accountId?: string | null
}

/** Query scope for API calls: the console's managed account, or none (the user's own account). */
export function useAdminScope(): AdminScope {
  const accountId = useTenantAccountId()
  return useMemo(() => (accountId ? { accountId } : {}), [accountId])
}
