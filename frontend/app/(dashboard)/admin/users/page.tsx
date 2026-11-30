'use client'

import { useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useAllUsers } from '@/hooks/use-admin'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { Search, Shield, UserRound } from 'lucide-react'

function apiErrorMessage(error: any, fallback = 'Request failed.') {
  return error?.response?.data?.message || error?.response?.data?.error || error?.message || fallback
}

function formatUserName(user: { firstName?: string; lastName?: string; email: string }) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim()
  return name || user.email
}

function formatAccounts(accounts?: Array<{ accountName: string; isDefault: boolean }>) {
  if (!accounts || accounts.length === 0) return 'No accounts'
  return accounts
    .map((account) => (account.isDefault ? `${account.accountName} (Default)` : account.accountName))
    .join(', ')
}

function formatRole(role?: string) {
  return role || 'user'
}

function isActiveUser(user: { canUseApp: boolean }) {
  return user.canUseApp !== false
}

export default function AdminUsersOverviewPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const router = useRouter()

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const canViewUsers = isSuperAdmin(currentUser)
  const { data: allUsers = [], isLoading } = useAllUsers({ enabled: canViewUsers })

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !canViewUsers) {
      router.replace('/home')
    }
  }, [status, isUserLoading, canViewUsers, router])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const raw = window.sessionStorage.getItem('admin-users:notice')
    if (!raw) return
    window.sessionStorage.removeItem('admin-users:notice')
    try {
      const parsed = JSON.parse(raw)
      if (parsed?.type === 'success' || parsed?.type === 'error') {
        setNotice(parsed)
      }
    } catch {
      // ignore malformed persisted notices
    }
  }, [])

  if (status === 'loading' || isUserLoading) {
    return null
  }

  if (status === 'unauthenticated') {
    return null
  }

  if (!canViewUsers) {
    return null
  }

  const tenantUsers = allUsers.filter((user) => user.role !== 'super_admin' && user.role !== 'admin')
  const searchedUsers = tenantUsers.filter((user) => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return true

    const values = [
      formatUserName(user),
      user.email,
      user.defaultRole || user.role,
      ...(user.accounts || []).map((account) => account.accountName),
    ]

    return values.some((value) => String(value || '').toLowerCase().includes(query))
  })

  const activeCount = tenantUsers.filter((user) => isActiveUser(user)).length
  const inactiveCount = tenantUsers.filter((user) => !isActiveUser(user)).length

  const rows = searchedUsers.filter((user) => {
    if (statusFilter === 'active') return isActiveUser(user)
    if (statusFilter === 'inactive') return !isActiveUser(user)
    return true
  })

  return (
    <DashboardLayout>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <h1 className="page-title">Users</h1>
            <p className="page-subtitle">Manage people, account access, and per-account roles.</p>
          </div>
          <div className="header-actions">
            <button type="button" className="ghost-btn" onClick={() => router.push('/admin/platform')}>
              <Shield size={16} />
              Platform Staff
            </button>
          </div>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.message}</div>}

        <div className="toolbar">
          <div className="search-shell">
            <Search size={16} className="search-icon" />
            <input
              className="search-input"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by user, email, role, or account"
            />
          </div>
          <div className="filter-group" aria-label="Filter users by status">
            <button
              type="button"
              className={`filter-chip ${statusFilter === 'all' ? 'filter-chip-active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              All
              <span className="filter-count">{tenantUsers.length}</span>
            </button>
            <button
              type="button"
              className={`filter-chip ${statusFilter === 'active' ? 'filter-chip-active' : ''}`}
              onClick={() => setStatusFilter('active')}
            >
              Active
              <span className="filter-count">{activeCount}</span>
            </button>
            <button
              type="button"
              className={`filter-chip ${statusFilter === 'inactive' ? 'filter-chip-active' : ''}`}
              onClick={() => setStatusFilter('inactive')}
            >
              Inactive
              <span className="filter-count">{inactiveCount}</span>
            </button>
          </div>
        </div>

        <div className="table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Accounts</th>
                <th>Status</th>
                <th>Updated</th>
                <th className="actions-column">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="identity-cell">
                      <div className="avatar">
                        <UserRound size={16} />
                      </div>
                      <div>
                        <button
                          type="button"
                          className="account-link"
                          onClick={() => router.push(`/admin/users/${user.id}`)}
                        >
                          {formatUserName(user)}
                        </button>
                        <div className="identity-subtitle">{user.email}</div>
                      </div>
                    </div>
                  </td>
                  <td>{formatRole(user.defaultRole || user.role)}</td>
                  <td>
                    <div className="accounts-cell">{formatAccounts(user.accounts)}</div>
                  </td>
                  <td>
                    <span className={`status-badge ${isActiveUser(user) ? 'status-active' : 'status-inactive'}`}>
                      {isActiveUser(user) ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td>{user.updatedAt ? new Date(user.updatedAt).toLocaleDateString() : 'N/A'}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="icon-action"
                        onClick={() => router.push(`/admin/users/${user.id}`)}
                      >
                        Open
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {!isLoading && rows.length === 0 && (
            <div className="empty-state">
              <div className="empty-title">No users found</div>
              <div className="empty-subtitle">
                {searchQuery.trim() || statusFilter !== 'all'
                  ? 'Try a different search or status filter.'
                  : 'Users with account access will appear here.'}
              </div>
            </div>
          )}
        </div>
      </div>

      <style jsx>{`
        .page-shell {
          width: 100%;
          padding: 18px 32px 32px;
          font-family: inherit;
        }
        .page-header {
          margin-bottom: 24px;
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
        }
        .page-title {
          font-size: 17px;
          font-weight: 600;
          color: #2f2f2f;
          margin: 0 0 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
          margin: 0;
        }
        .header-actions,
        .row-actions {
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .toolbar {
          margin-bottom: 16px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
        }
        .search-shell {
          display: flex;
          align-items: center;
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 10px 14px;
          max-width: 420px;
          gap: 10px;
        }
        .filter-group {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .filter-chip {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 7px 12px;
          border: 1px solid #d7d5d1;
          border-radius: 999px;
          background: #fff;
          color: #37352f;
          cursor: pointer;
          font-size: 13px;
          font-family: inherit;
          transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
        }
        .filter-chip:hover {
          background: #f7f6f3;
        }
        .filter-chip-active {
          background: var(--app-accent-soft-bg);
          border-color: var(--app-accent);
          color: var(--app-accent-hover);
        }
        .filter-count {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 20px;
          height: 20px;
          padding: 0 6px;
          border-radius: 999px;
          background: rgba(55,53,47,0.08);
          color: inherit;
          font-size: 12px;
          line-height: 1;
        }
        .search-icon {
          color: #787774;
          flex-shrink: 0;
        }
        .search-input {
          flex: 1;
          border: none;
          outline: none;
          font-size: 14px;
          color: #37352f;
          background: transparent;
          font-family: inherit;
        }
        .search-input::placeholder { color: #9b9a97; }
        .table-shell {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: auto;
        }
        .data-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        .data-table th {
          text-align: left;
          padding: 10px 14px;
          font-weight: 600;
          color: #787774;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          border-bottom: 1px solid #e9e9e7;
          background: #fafaf9;
          white-space: nowrap;
        }
        .data-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          vertical-align: top;
        }
        .data-table tbody tr:last-child td { border-bottom: none; }
        .data-table tbody tr:hover { background: #fafaf9; }
        .actions-column { width: 120px; text-align: center; }
        .identity-cell {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .avatar {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          background: var(--app-accent);
          color: #fff;
          display: flex;
          align-items: center;
          justify-content: center;
          flex: 0 0 36px;
        }
        .account-link {
          padding: 0;
          border: none;
          background: transparent;
          color: #37352f;
          font-size: 13px;
          font-weight: 600;
          font-family: inherit;
          cursor: pointer;
          text-align: left;
        }
        .account-link:hover {
          color: var(--app-accent-hover);
        }
        .account-link:focus-visible {
          outline: 2px solid var(--app-accent-ring);
          outline-offset: 3px;
          border-radius: 4px;
        }
        .identity-subtitle {
          color: #787774;
          font-size: 12px;
        }
        .accounts-cell {
          max-width: 360px;
          color: #37352f;
          line-height: 1.45;
        }
        .status-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 400;
          white-space: nowrap;
        }
        .status-active {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .status-inactive {
          background: #fce8e6;
          color: #c0362c;
        }
        .ghost-btn, .icon-action {
          padding: 8px 16px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 13px;
          cursor: pointer;
          color: #37352f;
          white-space: nowrap;
          font-family: inherit;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .ghost-btn:hover:not(:disabled), .icon-action:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled, .icon-action:disabled { opacity: 0.6; cursor: not-allowed; }
        .notice {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .notice.success {
          background: #dbf5e0;
          color: #1a7f37;
          border: 1px solid #a3d9b1;
        }
        .notice.error {
          background: #fce8e6;
          color: #c0362c;
          border: 1px solid #f0b8b4;
        }
        .empty-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
        }
        .empty-title { font-size: 14px; font-weight: 600; color: #37352f; }
        .empty-subtitle { margin-top: 6px; font-size: 13px; color: #a5a5a0; }

        @media (max-width: 900px) {
          .page-shell { padding: 16px; }
          .page-header { flex-direction: column; }
          .toolbar { align-items: stretch; }
          .filter-group { width: 100%; }
          .row-actions { flex-direction: column; align-items: stretch; }
        }
      `}</style>
    </DashboardLayout>
  )
}
