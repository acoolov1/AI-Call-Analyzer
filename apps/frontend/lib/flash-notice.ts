export interface FlashNotice {
  type: 'success' | 'error'
  message: string
}

/** Admin user list: notices from the user detail page (e.g. after a delete). */
export const USERS_NOTICE_KEY = 'admin-users'

const pending = new Map<string, FlashNotice>()

/**
 * One-time notice handed from one page to the next across a client-side navigation
 * (e.g. "User deleted" shown on the list after leaving the deleted user's page).
 */
export function setFlashNotice(key: string, notice: FlashNotice) {
  pending.set(key, notice)
}

export function peekFlashNotice(key: string): FlashNotice | null {
  return pending.get(key) ?? null
}

export function clearFlashNotice(key: string) {
  pending.delete(key)
}
