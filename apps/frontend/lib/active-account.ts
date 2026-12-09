/**
 * The customer account this browser tab works in. Kept per tab (sessionStorage) and sent as
 * `?accountId=` with every API call by lib/api-client, so two tabs can work in two accounts.
 * A tab without one works in the member's default account until /user pins it. The console
 * doesn't use this: its account comes from the URL.
 */
const STORAGE_KEY = 'wisecall:activeAccount'

export function getActiveAccountId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function setActiveAccountId(accountId: string | null) {
  if (typeof window === 'undefined') return
  try {
    if (accountId) {
      window.sessionStorage.setItem(STORAGE_KEY, accountId)
    } else {
      window.sessionStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // Storage unavailable: requests fall back to the default account.
  }
}
