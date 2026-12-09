'use client'

import { useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import Toggle from '@/components/ui/Toggle'
import { useCreateStaff, useDeleteStaff, useStaff, useUpdateStaffStatus } from '@/hooks/use-admin'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { Shield, Trash2 } from 'lucide-react'
import { apiErrorMessage } from '@/lib/api-errors'

export default function AdminsPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()

  const [notice, setNotice] = useState<string>('')
  const [form, setForm] = useState({
    email: '',
    password: '',
  })

  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const can = (key: string) => isSuperAdmin(currentUser) || hasPermission(myPermissions, key)
  const canView = can('admins.view')
  const canEdit = can('admins.edit')
  const canDelete = can('admins.delete')

  const { data: staff = [], isLoading } = useStaff({ enabled: canView })
  const createUserMutation = useCreateStaff()
  const updateStatusMutation = useUpdateStaffStatus()
  const deleteUserMutation = useDeleteStaff()

  if (status === 'loading' || isUserLoading || (!!currentUser && !isSuperAdmin(currentUser) && isPermsLoading)) {
    return null
  }

  if (status === 'unauthenticated') {
    redirect('/login')
  }

  if (!canView) {
    redirect('/console')
  }

  const handleCreateAdmin = async () => {
    try {
      await createUserMutation.mutateAsync({
        email: form.email.trim(),
        password: form.password,
        role: 'admin',
      })
      setForm({
        email: '',
        password: '',
      })
      setNotice('Platform admin created successfully.')
    } catch (error) {
      setNotice(apiErrorMessage(error, 'Failed to create platform admin.'))
    }
  }

  const handleToggleActive = async (userId: string, active: boolean) => {
    try {
      await updateStatusMutation.mutateAsync({ userId, status: active ? 'active' : 'inactive' })
      setNotice(active ? 'Admin reactivated.' : 'Admin deactivated.')
    } catch (error) {
      setNotice(apiErrorMessage(error, 'Failed to update access.'))
    }
  }

  const handleDelete = async (userId: string, email: string) => {
    if (!window.confirm(`Delete platform admin ${email}? This also removes their call records.`)) return
    try {
      await deleteUserMutation.mutateAsync(userId)
      setNotice(`${email} deleted.`)
    } catch (error) {
      setNotice(apiErrorMessage(error, 'Failed to delete platform admin.'))
    }
  }

  return (
    <>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <h1 className="page-title">Admins</h1>
            <p className="page-subtitle">Platform staff who run the console. Customer users are managed under Users.</p>
          </div>
        </div>

        {notice ? <div className="notice">{notice}</div> : null}

        {canEdit && (
          <div className="create-card">
            <div className="section-heading">Create Platform Admin</div>
            <div className="create-grid">
              <input
                className="text-input"
                placeholder="Email"
                value={form.email}
                onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))}
              />
              <input
                className="text-input"
                type="password"
                placeholder="Initial password"
                value={form.password}
                onChange={(event) => setForm((prev) => ({ ...prev, password: event.target.value }))}
              />
              <button
                type="button"
                className="primary-btn"
                disabled={createUserMutation.isPending || !form.email.trim() || form.password.length < 8}
                onClick={handleCreateAdmin}
              >
                {createUserMutation.isPending ? 'Creating...' : 'Create Admin'}
              </button>
            </div>
          </div>
        )}

        <div className="table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>Staff Member</th>
                <th>Role</th>
                <th>Status</th>
                <th>Created</th>
                <th className="actions-column">Actions</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="identity-cell">
                      <div className="avatar">
                        <Shield size={16} />
                      </div>
                      <div>
                        <div className="identity-title">{[user.firstName, user.lastName].filter(Boolean).join(' ') || user.email}</div>
                        <div className="identity-subtitle">{user.email}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={`role-badge ${user.platformRole === 'super_admin' ? 'super' : 'admin'}`}>{user.platformRole}</span>
                  </td>
                  <td>
                    {user.platformRole === 'super_admin' ? (
                      <span className="static-access">Always on</span>
                    ) : (
                      <Toggle
                        disabled={!canEdit || updateStatusMutation.isPending}
                        checked={user.status === 'active'}
                        onChange={(active) => handleToggleActive(user.id, active)}
                        label={user.status === 'active' ? 'Active' : 'Inactive'}
                      />
                    )}
                  </td>
                  <td>{user.createdAt ? new Date(user.createdAt).toLocaleDateString() : 'N/A'}</td>
                  <td>
                    {user.platformRole === 'super_admin' ? (
                      <span className="static-access">Protected</span>
                    ) : !canDelete ? null : (
                      <button
                        type="button"
                        className="delete-btn"
                        disabled={deleteUserMutation.isPending}
                        onClick={() => handleDelete(user.id, user.email)}
                      >
                        <Trash2 size={15} />
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {!isLoading && staff.length === 0 && (
            <div className="empty-state">
              <div className="empty-title">No platform staff found</div>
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
        .primary-btn {
          padding: 8px 18px;
          background: var(--app-accent);
          color: #fff;
          border: none;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          font-family: inherit;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .delete-btn {
          padding: 8px 16px;
          border: 1px solid #f0b8b4;
          background: #fff;
          border-radius: 7px;
          font-size: 13px;
          cursor: pointer;
          color: #c0362c;
          white-space: nowrap;
          font-family: inherit;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .delete-btn:hover:not(:disabled) { background: #fce8e6; }
        .delete-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .notice {
          margin-bottom: 16px;
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
          background: #dbf5e0;
          color: #1a7f37;
          border: 1px solid #a3d9b1;
        }
        .create-card {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 20px 24px;
          margin-bottom: 18px;
        }
        .section-heading {
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          margin-bottom: 12px;
        }
        .create-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;
          align-items: center;
        }
        .text-input {
          width: 100%;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          padding: 9px 12px;
          background: #fff;
          font-size: 13px;
          color: #37352f;
          box-sizing: border-box;
          font-family: inherit;
        }
        .text-input:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }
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
          vertical-align: middle;
        }
        .data-table tbody tr:last-child td { border-bottom: none; }
        .data-table tbody tr:hover { background: #fafaf9; }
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
        .identity-title { font-weight: 600; color: #37352f; }
        .identity-subtitle { font-size: 12px; color: #787774; }
        .role-badge {
          display: inline-flex;
          padding: 2px 8px;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 400;
        }
        .role-badge.super {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .role-badge.admin {
          background: #fef3c7;
          color: #92400e;
        }
        .static-access {
          font-size: 12px;
          color: #37352f;
          background: rgba(55,53,47,0.09);
          padding: 2px 8px;
          border-radius: 3px;
          display: inline-flex;
        }
        .empty-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
        }
        .empty-title {
          font-size: 14px;
          font-weight: 600;
          color: #37352f;
        }

        @media (max-width: 1100px) {
          .page-shell { padding: 16px; }
          .page-header { flex-direction: column; }
          .create-grid { grid-template-columns: 1fr; }
        }
      `}</style>
    </>
  )
}
