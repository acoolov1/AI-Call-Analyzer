'use client'

import React, { createContext, useContext, useCallback, useSyncExternalStore, ReactNode } from 'react'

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

interface Selection {
  id: string | null
  email: string | null
  accountId: string | null
}

const AdminUserContext = createContext<AdminUserContextType | undefined>(undefined)

const STORAGE_KEY = 'wisecall:selectedAccountView'
const NO_SELECTION: Selection = { id: null, email: null, accountId: null }

function readPersistedSelection(): Selection {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return NO_SELECTION
    const parsed = JSON.parse(raw)
    const id = typeof parsed?.id === 'string' ? parsed.id : null
    const email = typeof parsed?.email === 'string' ? parsed.email : null
    const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId : null
    return { id, email, accountId }
  } catch {
    return NO_SELECTION
  }
}

// The selection is kept in memory (loaded from localStorage on first client read) so it keeps
// working when storage is unavailable; localStorage only carries it across page loads.
let current: Selection | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSelection(): Selection {
  if (!current) current = readPersistedSelection()
  return current
}

const getServerSelection = () => NO_SELECTION

function setSelection(next: Selection) {
  current = next
  try {
    if (next.id === null && next.accountId === null && next.email === null) {
      window.localStorage.removeItem(STORAGE_KEY)
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // storage unavailable: the in-memory selection still applies for this page load
  }
  listeners.forEach((listener) => listener())
}

const subscribeNever = () => () => {}

export function AdminUserProvider({ children }: { children: ReactNode }) {
  const selection = useSyncExternalStore(subscribe, getSelection, getServerSelection)
  const isHydrated = useSyncExternalStore(subscribeNever, () => true, () => false)

  const selectUser = useCallback((userId: string, email: string, accountId?: string | null) => {
    setSelection({ id: userId, email, accountId: accountId || null })
  }, [])

  const selectAccount = useCallback((accountId: string, label?: string | null) => {
    setSelection({ id: null, email: label || null, accountId })
  }, [])

  const clearSelection = useCallback(() => {
    setSelection(NO_SELECTION)
  }, [])

  const isViewingAsAdmin = selection.accountId !== null || selection.id !== null

  return (
    <AdminUserContext.Provider
      value={{
        selectedUserId: selection.id,
        selectedAccountId: selection.accountId,
        selectedUserEmail: selection.email,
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
