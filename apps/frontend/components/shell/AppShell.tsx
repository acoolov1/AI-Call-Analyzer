'use client'

import type { ReactNode } from 'react'
import { signOut } from 'next-auth/react'
import AppSidebar from './AppSidebar'
import ShellFrame from './ShellFrame'
import { useUser } from '@/hooks/use-user'
import { canUseApp, isSuperAdmin } from '@/lib/permissions'

/** Shell for the end-user app (home, call history, voicemail, account settings). */
export default function AppShell({ children }: { children: ReactNode }) {
  const { data: currentUser } = useUser()
  const accountInactive = currentUser && !isSuperAdmin(currentUser) && !canUseApp(currentUser)

  return (
    <ShellFrame sidebar={<AppSidebar />}>
      {accountInactive ? (
        <div className="blocked-state">
          <div className="blocked-card">
            <h1>Account Inactive</h1>
            <p>Your account has been deactivated by an administrator. Contact support to restore access.</p>
            <button type="button" className="signout-btn" onClick={() => signOut({ callbackUrl: '/login' })}>
              Sign out
            </button>
          </div>
        </div>
      ) : (
        children
      )}
      <style jsx>{`
        .blocked-state {
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 32px;
          background: #fafaf9;
        }
        .blocked-card {
          width: 100%;
          max-width: 520px;
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 28px 32px;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.08);
          text-align: center;
          color: #37352f;
        }
        .blocked-card h1 {
          margin: 0 0 10px;
          font-size: 20px;
          font-weight: 600;
        }
        .blocked-card p {
          margin: 0;
          color: #787774;
          font-size: 14px;
          line-height: 1.6;
        }
        .signout-btn {
          margin-top: 20px;
          padding: 8px 18px;
          background: var(--app-accent);
          color: #fff;
          border: none;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          font-family: inherit;
        }
        .signout-btn:hover {
          background: var(--app-accent-hover);
        }
      `}</style>
    </ShellFrame>
  )
}
