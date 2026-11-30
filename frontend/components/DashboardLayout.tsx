'use client'

import { signOut } from 'next-auth/react'
import Sidebar from './Sidebar'
import { useUser } from '@/hooks/use-user'
import { canUseApp, isSuperAdmin } from '@/lib/permissions'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { data: currentUser } = useUser()
  const accountInactive = currentUser && !isSuperAdmin(currentUser) && !canUseApp(currentUser)

  return (
    <div className="dashboard-layout">
      <Sidebar />
      <div className="main-content">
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
      </div>
      <style jsx>{`
        .dashboard-layout {
          display: flex;
          min-height: 100vh;
          background: #ffffff;
        }
        
        .main-content {
          margin-left: 280px;
          flex: 1;
          padding: 0;
          width: calc(100% - 280px);
        }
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
        
        @media (max-width: 768px) {
          .dashboard-layout {
            flex-direction: column;
          }
          .main-content {
            margin-left: 0;
            width: 100%;
            padding: 0;
          }
        }
      `}</style>
    </div>
  )
}

