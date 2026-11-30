'use client'

import React, { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

interface CompanyContextType {
  selectedCompanyAccountId: string | null
  selectCompanyAccount: (accountId: string | null) => void
  clearCompanyAccount: () => void
}

const CompanyContext = createContext<CompanyContextType | undefined>(undefined)
const STORAGE_KEY = 'wisecall:selectedCompanyAccount'

function readPersistedAccountId() {
  try {
    if (typeof window === 'undefined') return null
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw && typeof raw === 'string' ? raw : null
  } catch {
    return null
  }
}

export function CompanyProvider({ children }: { children: ReactNode }) {
  const [selectedCompanyAccountId, setSelectedCompanyAccountId] = useState<string | null>(() => readPersistedAccountId())

  const selectCompanyAccount = useCallback((accountId: string | null) => {
    setSelectedCompanyAccountId(accountId)
    try {
      if (typeof window !== 'undefined') {
        if (accountId) {
          window.localStorage.setItem(STORAGE_KEY, accountId)
        } else {
          window.localStorage.removeItem(STORAGE_KEY)
        }
      }
    } catch {
      // ignore storage failures
    }
  }, [])

  const clearCompanyAccount = useCallback(() => {
    selectCompanyAccount(null)
  }, [selectCompanyAccount])

  const value = useMemo(() => ({
    selectedCompanyAccountId,
    selectCompanyAccount,
    clearCompanyAccount,
  }), [selectedCompanyAccountId, selectCompanyAccount, clearCompanyAccount])

  return (
    <CompanyContext.Provider value={value}>
      {children}
    </CompanyContext.Provider>
  )
}

export function useCompanyContext() {
  const context = useContext(CompanyContext)
  if (!context) {
    throw new Error('useCompanyContext must be used within CompanyProvider')
  }
  return context
}
