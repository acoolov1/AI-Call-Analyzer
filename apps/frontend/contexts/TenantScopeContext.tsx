'use client'

import { createContext, useContext, type ReactNode } from 'react'

/**
 * The customer account being managed in the console (/console/accounts/[accountId]/...).
 * Outside that route tree there is no tenant scope and requests act on the user's own account.
 */
const TenantScopeContext = createContext<string | null>(null)

export function TenantScopeProvider({ accountId, children }: { accountId: string; children: ReactNode }) {
  return <TenantScopeContext.Provider value={accountId}>{children}</TenantScopeContext.Provider>
}

export function useTenantAccountId(): string | null {
  return useContext(TenantScopeContext)
}
