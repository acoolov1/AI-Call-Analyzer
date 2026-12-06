'use client'

import React, { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react'

interface AdminUserContextType {
  selectedUserId: string | null
  selectedAccountId: string | null
  selectedUserEmail: string | null
  isViewingAsAdmin: boolean
  isHydrated: boolean
  selectUser: (userId: string, email: string, accountId?: string | null) => void
  selectAccount: (accountId: string, label?: string | null) => void
  clearSelection: () => void
}

const AdminUserContext = createContext<AdminUserContextType | undefined>(undefined)

const STORAGE_KEY = 'wisecall:selectedAccountView'

function readPersistedUser(): { id: string | null; email: string | null; accountId: string | null } {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null
    if (!raw) return { id: null, email: null, accountId: null }
    const parsed = JSON.parse(raw)
    const id = typeof parsed?.id === 'string' ? parsed.id : null
    const email = typeof parsed?.email === 'string' ? parsed.email : null
    const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId : null
    return { id, email, accountId }
  } catch {
    return { id: null, email: null, accountId: null }
  }
}

export function AdminUserProvider({ children }: { children: ReactNode }) {
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null)
  const [selectedUserEmail, setSelectedUserEmail] = useState<string | null>(null)
  const [isHydrated, setIsHydrated] = useState(false)

  useEffect(() => {
    const persisted = readPersistedUser()
    setSelectedUserId(persisted.id)
    setSelectedAccountId(persisted.accountId)
    setSelectedUserEmail(persisted.email)
    setIsHydrated(true)
  }, [])

  const selectUser = useCallback((userId: string, email: string, accountId?: string | null) => {
    setSelectedUserId(userId)
    setSelectedAccountId(accountId || null)
    setSelectedUserEmail(email)
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: userId, email, accountId: accountId || null }))
      }
    } catch {
      // ignore
    }
  }, [])

  const selectAccount = useCallback((accountId: string, label?: string | null) => {
    setSelectedUserId(null)
    setSelectedAccountId(accountId)
    setSelectedUserEmail(label || null)
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: null, email: label || null, accountId }))
      }
    } catch {
      // ignore
    }
  }, [])

  const clearSelection = useCallback(() => {
    setSelectedUserId(null)
    setSelectedAccountId(null)
    setSelectedUserEmail(null)
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(STORAGE_KEY)
      }
    } catch {
      // ignore
    }
  }, [])

  const isViewingAsAdmin = selectedAccountId !== null || selectedUserId !== null

  return (
    <AdminUserContext.Provider
      value={{
        selectedUserId,
        selectedAccountId,
        selectedUserEmail,
        isViewingAsAdmin,
        isHydrated,
        selectUser,
        selectAccount,
        clearSelection,
      }}
    >
      {children}
    </AdminUserContext.Provider>
  )
}

export function useAdminUser() {
  const context = useContext(AdminUserContext)
  if (context === undefined) {
    throw new Error('useAdminUser must be used within AdminUserProvider')
  }
  return context
}

