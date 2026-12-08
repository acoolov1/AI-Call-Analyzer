'use client'

import { useMemo } from 'react'
import { useTenantAccountId } from '@/contexts/TenantScopeContext'

export type TenantScope = {
  accountId?: string | null
}

/** Query scope for API calls: the console's managed account, or none (the user's own account). */
export function useTenantScope(): TenantScope {
  const accountId = useTenantAccountId()
  return useMemo(() => (accountId ? { accountId } : {}), [accountId])
}
