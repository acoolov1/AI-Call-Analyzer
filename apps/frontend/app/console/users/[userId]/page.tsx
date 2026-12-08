'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useParams, useRouter } from 'next/navigation'
import Toggle from '@/components/ui/Toggle'
import { useAdminAccounts } from '@/hooks/use-admin-accounts'
import { useAdminUserAccountSites, useDeleteUser, useRemoveUserMembership, useUpdateUserAccess, useUpsertUserMembership, useUserDetails, useUserMemberships } from '@/hooks/use-admin'
import type { AdminUserMembership } from '@wisecall/types'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { apiErrorMessage } from '@/lib/api-errors'
import { USERS_NOTICE_KEY, setFlashNotice } from '@/lib/flash-notice'

type MembershipFormState = {
  accountId: string
  siteId: string
  role: 'account_owner' | 'account_admin' | 'user'
  isDefault: boolean
}

const emptyMembershipForm: MembershipFormState = {
  accountId: '',
  siteId: '',
  role: 'user',
  isDefault: false,
}

function formatName(user?: { firstName?: string; lastName?: string; email?: string }) {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim()
  return name || user?.email || 'User'
}

function roleClass(role: string) {
  if (role === 'account_owner') return 'role-account_owner'
  if (role === 'account_admin') return 'role-account_admin'
  return 'role-user'
}

export default function AdminUserDetailPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const router = useRouter()
  const params = useParams<{ userId: string }>()
  const userId = typeof params?.userId === 'string' ? params.userId : ''

  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canViewUsers = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'accounts.view')
  const canEditUsers = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'accounts.edit')
  const canDeleteUsers = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'accounts.delete')

  const { data: userDetail } = useUserDetails(userId || null)
  const { data: memberships = [], isLoading: membershipsLoading } = useUserMemberships(userId || null, { enabled: !!userId && canViewUsers })
  const { data: allAccounts = [] } = useAdminAccounts('', { enabled: canViewUsers })

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [membershipModalOpen, setMembershipModalOpen] = useState(false)
  const [membershipForm, setMembershipForm] = useState<MembershipFormState>(emptyMembershipForm)
  const [editingMembershipAccountId, setEditingMembershipAccountId] = useState<string | null>(null)
  const [membershipModalError, setMembershipModalError] = useState<string | null>(null)
  const [userStatusModalOpen, setUserStatusModalOpen] = useState(false)
  const [deleteUserModalOpen, setDeleteUserModalOpen] = useState(false)
  const [deleteUserConfirmText, setDeleteUserConfirmText] = useState('')

  const selectedAccountIdForModal = membershipForm.accountId || editingMembershipAccountId || null
  const { data: accountSites = [] } = useAdminUserAccountSites(selectedAccountIdForModal, {
    enabled: membershipModalOpen && !!selectedAccountIdForModal && canViewUsers,
  })
  const membershipSiteId =
    membershipForm.siteId || accountSites.find((site) => site.isPrimary)?.id || accountSites[0]?.id || ''

  const updateAccessMutation = useUpdateUserAccess()
  const deleteUserMutation = useDeleteUser()
  const upsertMembershipMutation = useUpsertUserMembership(userId || 'pending')
  const removeMembershipMutation = useRemoveUserMembership(userId || 'pending')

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
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !canViewUsers) {
      router.replace('/console')
    }
  }, [status, isUserLoading, isPermsLoading, canViewUsers, router])

  if (status === 'loading' || isUserLoading) return null
  if (status === 'unauthenticated') return null
  if (!canViewUsers) return null

  const assignedAccountIds = new Set(memberships.map((membership) => membership.accountId))
  const addableAccounts = allAccounts.filter((account) => !assignedAccountIds.has(account.id) || account.id === editingMembershipAccountId)
  const isPlatformUser = userDetail?.role === 'super_admin' || userDetail?.role === 'admin'
  const editingOwner = memberships.some((membership) => membership.accountId === editingMembershipAccountId && membership.role === 'account_owner')
  const selectedAccountHasOwner = Boolean(allAccounts.find((account) => account.id === membershipForm.accountId)?.owner)
  const canChooseOwner = editingOwner || (!editingMembershipAccountId && !selectedAccountHasOwner)

  const defaultMembership =
    userDetail?.defaultMembership || memberships.find((membership) => membership.isDefault) || memberships[0] || null

  const openCreateMembershipModal = () => {
    setEditingMembershipAccountId(null)
    setMembershipModalError(null)
    setMembershipForm({
      ...emptyMembershipForm,
      isDefault: memberships.length === 0,
    })
    setMembershipModalOpen(true)
  }

  const openEditMembershipModal = (membership: AdminUserMembership) => {
    setEditingMembershipAccountId(membership.accountId)
    setMembershipModalError(null)
    setMembershipForm({
      accountId: membership.accountId,
      siteId: membership.siteId || '',
      role: membership.role,
      isDefault: membership.isDefault,
    })
    setMembershipModalOpen(true)
  }

  const handleToggleAppAccess = async (canUseApp: boolean) => {
    try {
      await updateAccessMutation.mutateAsync({ userId, canUseApp })
      setNotice({ type: 'success', message: 'User access updated.' })
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to update user access.') })
    }
  }

  const handleToggleUserStatus = async () => {
    if (!userDetail) return
    try {
      await updateAccessMutation.mutateAsync({
        userId,
        canUseApp: !userDetail.canUseApp,
      })
      setUserStatusModalOpen(false)
      setNotice({
        type: 'success',
        message: userDetail.canUseApp
          ? 'User deactivated. Account memberships and PBX links were kept intact.'
          : 'User reactivated. They can sign back in anywhere they still have account access.',
      })
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to update user status.') })
    }
  }

  const handleSaveMembership = async () => {
    setMembershipModalError(null)
    try {
      await upsertMembershipMutation.mutateAsync({
        accountId: membershipForm.accountId,
        siteId: membershipSiteId || null,
        role: membershipForm.role,
        isDefault: membershipForm.isDefault,
      })
      setMembershipModalOpen(false)
      setNotice({ type: 'success', message: editingMembershipAccountId ? 'Account access updated.' : 'Account access added.' })
    } catch (error) {
      setMembershipModalError(apiErrorMessage(error, 'Failed to save account access.'))
    }
  }

  const handleRemoveMembership = async (membership: AdminUserMembership) => {
    if (!window.confirm(`Remove ${membership.accountName} access from ${userDetail?.email}?`)) return
    try {
      await removeMembershipMutation.mutateAsync(membership.accountId)
      setNotice({ type: 'success', message: 'Account access removed.' })
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to remove account access.') })
    }
  }

  const handleDeleteUser = async () => {
    if (!userDetail) return
    if (deleteUserConfirmText.trim() !== userDetail.email) {
      setNotice({ type: 'error', message: 'Type the exact user email to confirm permanent deletion.' })
      return
    }

    try {
      await deleteUserMutation.mutateAsync(userId)
      setFlashNotice(USERS_NOTICE_KEY, { type: 'success', message: 'User deleted permanently.' })
      router.push('/console/users')
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to delete user.') })
    }
  }

  return (
    <>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <button type="button" className="back-link" onClick={() => router.push('/console/users')}>
              <ArrowLeft size={15} />
              Back to Users
            </button>
            <h1 className="page-title">{formatName(userDetail)}</h1>
            <p className="page-subtitle">Manage account access, per-account roles, and user capabilities.</p>
          </div>
          <div className="header-actions">
            {canEditUsers && !isPlatformUser && (
              <button type="button" className="primary-btn" onClick={openCreateMembershipModal}>
                <Plus size={16} />
                Add Account Access
              </button>
            )}
          </div>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.message}</div>}

        <div className="settings-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">User Summary</h2>
              <p className="section-subtitle">Current user identity and platform-level capability flags.</p>
            </div>
          </div>

          <div className="settings-grid">
            <label className="field-group">
              <span className="field-label">Name</span>
              <input value={formatName(userDetail)} disabled />
            </label>
            <label className="field-group">
              <span className="field-label">Email</span>
              <input value={userDetail?.email || ''} disabled />
            </label>
            <label className="field-group">
              <span className="field-label">Default account</span>
              <input value={userDetail?.defaultAccountName || defaultMembership?.accountName || 'No account'} disabled />
            </label>
            <label className="field-group">
              <span className="field-label">Default role</span>
              <input value={userDetail?.defaultRole || defaultMembership?.role || ''} disabled />
            </label>
            <label className="field-group">
              <span className="field-label">Active role</span>
              <input value={userDetail?.activeRole || userDetail?.role || ''} disabled />
            </label>
          </div>

          <div className="toggle-row">
            <Toggle
              checked={Boolean(userDetail?.canUseApp)}
              disabled={!canEditUsers || !userDetail || updateAccessMutation.isPending}
              onChange={handleToggleAppAccess}
              label={`Core App: ${userDetail?.canUseApp ? 'Enabled' : 'Disabled'}`}
            />
          </div>
        </div>

        <div className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Account Memberships</h2>
              <p className="section-subtitle">Each attached account can have its own role and default site.</p>
            </div>
          </div>

          <div className="table-shell">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Site</th>
                  <th>Default</th>
                  <th>Status</th>
                  <th className="actions-column">Actions</th>
                </tr>
              </thead>
              <tbody>
                {memberships.map((membership) => (
                  <tr key={membership.accountId}>
                    <td>
                      <div className="stack-cell">
                        <span className="cell-title">{membership.accountName}</span>
                        <span className="cell-subtitle">{membership.accountId}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`role-badge ${roleClass(membership.role)}`}>{membership.role}</span>
                    </td>
                    <td>
                      <div className="stack-cell">
                        <span>{membership.siteName || 'No site'}</span>
                        <span className="cell-subtitle">{membership.siteTimezone || 'UTC'}</span>
                      </div>
                    </td>
                    <td>{membership.isDefault ? 'Default' : 'Secondary'}</td>
                    <td>
                      <span className={`status-badge ${membership.accountStatus === 'inactive' ? 'status-inactive' : 'status-live'}`}>
                        {membership.accountStatus === 'inactive' ? 'Inactive' : 'Active'}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="icon-action" onClick={() => openEditMembershipModal(membership)}>
                          Edit
                        </button>
                        <button type="button" className="delete-btn" onClick={() => handleRemoveMembership(membership)}>
                          <Trash2 size={15} />
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!membershipsLoading && memberships.length === 0 && (
              <div className="empty-state">No account memberships found.</div>
            )}
          </div>
        </div>

        <div className="section-card danger-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">User Access & Deletion</h2>
              <p className="section-subtitle">Deactivate this person globally or permanently remove them from every account and site they can access.</p>
            </div>
          </div>

          <div className="danger-grid">
            <div className="danger-item">
              <div className="danger-copy">
                <div className="danger-title">{userDetail?.canUseApp ? 'Deactivate User' : 'Reactivate User'}</div>
                <div className="danger-text">
                  {userDetail?.canUseApp
                    ? 'Block this person from signing into the app while keeping their memberships, per-account roles, site selections, and PBX assignments intact.'
                    : 'Restore sign-in access without changing any of their saved account memberships or PBX assignments.'}
                </div>
              </div>
              {canEditUsers && (
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={updateAccessMutation.isPending}
                  onClick={() => setUserStatusModalOpen(true)}
                >
                  {userDetail?.canUseApp
                    ? (updateAccessMutation.isPending ? 'Deactivating...' : 'Deactivate User')
                    : (updateAccessMutation.isPending ? 'Reactivating...' : 'Reactivate User')}
                </button>
              )}
            </div>

            <div className="danger-item danger-item-delete">
              <div className="danger-copy">
                <div className="danger-title">Delete User Permanently</div>
                <div className="danger-text">
                  Remove this user globally from the app, all account memberships, all site links, extension assignments, portal invites, and associated call records. This cannot be undone.
                </div>
              </div>
              {canDeleteUsers && (
                <button
                  type="button"
                  className="delete-btn"
                  disabled={deleteUserMutation.isPending}
                  onClick={() => {
                    setDeleteUserConfirmText('')
                    setDeleteUserModalOpen(true)
                  }}
                >
                  {deleteUserMutation.isPending ? 'Deleting...' : 'Delete User'}
                </button>
              )}
            </div>
          </div>
        </div>

        {membershipModalOpen && (
          <div className="modal-overlay" onClick={() => setMembershipModalOpen(false)}>
            <div className="modal" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">{editingMembershipAccountId ? 'Edit Account Access' : 'Add Account Access'}</div>
              {membershipModalError && <div className="notice error">{membershipModalError}</div>}
              <div className="modal-grid">
                <label className="modal-field full">
                  <span>Account</span>
                  <select
                    value={membershipForm.accountId}
                    onChange={(event) => setMembershipForm((prev) => ({
                      ...prev,
                      accountId: event.target.value,
                      siteId: '',
                      role: prev.role === 'account_owner' ? 'user' : prev.role,
                    }))}
                    disabled={Boolean(editingMembershipAccountId)}
                  >
                    <option value="">Select an account</option>
                    {addableAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.owner ? account.name : `${account.name} (no owner yet)`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="modal-field">
                  <span>Role</span>
                  <select
                    value={membershipForm.role}
                    disabled={editingOwner}
                    title={editingOwner ? 'Transfer ownership from the account settings to change the owner' : undefined}
                    onChange={(event) => setMembershipForm((prev) => ({
                      ...prev,
                      role: event.target.value as MembershipFormState['role'],
                    }))}
                  >
                    {canChooseOwner && <option value="account_owner">account_owner</option>}
                    <option value="account_admin">account_admin</option>
                    <option value="user">user</option>
                  </select>
                </label>
                <label className="modal-field">
                  <span>Site</span>
                  <select
                    value={membershipSiteId}
                    onChange={(event) => setMembershipForm((prev) => ({ ...prev, siteId: event.target.value }))}
                    disabled={!selectedAccountIdForModal}
                  >
                    <option value="">Select a site</option>
                    {accountSites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name}{site.isPrimary ? ' (Primary)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="modal-field full checkbox-field">
                  <input
                    type="checkbox"
                    checked={membershipForm.isDefault}
                    onChange={(event) => setMembershipForm((prev) => ({ ...prev, isDefault: event.target.checked }))}
                  />
                  <span>Make this the default account</span>
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setMembershipModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={upsertMembershipMutation.isPending || !membershipForm.accountId || !membershipForm.role}
                  onClick={handleSaveMembership}
                >
                  {upsertMembershipMutation.isPending ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        )}

        {userStatusModalOpen && userDetail && (
          <div className="modal-overlay" onClick={() => setUserStatusModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">{userDetail.canUseApp ? 'Deactivate User' : 'Reactivate User'}</div>
              <p className="modal-body">
                {userDetail.canUseApp
                  ? `Deactivate ${userDetail.email}? They will lose app access across every attached account until you reactivate them. Their memberships, site assignments, and PBX links will stay intact.`
                  : `Reactivate ${userDetail.email} and restore app access anywhere they still have account membership?`}
              </p>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setUserStatusModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={updateAccessMutation.isPending}
                  onClick={handleToggleUserStatus}
                >
                  {userDetail.canUseApp
                    ? (updateAccessMutation.isPending ? 'Deactivating...' : 'Deactivate')
                    : (updateAccessMutation.isPending ? 'Reactivating...' : 'Reactivate')}
                </button>
              </div>
            </div>
          </div>
        )}

        {deleteUserModalOpen && userDetail && (
          <div className="modal-overlay" onClick={() => setDeleteUserModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">Delete User Permanently</div>
              <p className="modal-body">
                Delete <strong>{userDetail.email}</strong> from the application entirely. This removes them from every account and site they can access and also clears their user-linked records.
              </p>
              <label className="modal-field">
                <span>Type user email to confirm</span>
                <input
                  value={deleteUserConfirmText}
                  onChange={(event) => setDeleteUserConfirmText(event.target.value)}
                  placeholder={userDetail.email}
                />
              </label>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setDeleteUserModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="delete-btn"
                  disabled={deleteUserMutation.isPending || deleteUserConfirmText.trim() !== userDetail.email}
                  onClick={handleDeleteUser}
                >
                  {deleteUserMutation.isPending ? 'Deleting...' : 'Delete User'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <style jsx>{`
        .page-shell {
          width: 100%;
          padding: 18px 32px 32px;
          font-family: inherit;
          display: grid;
          gap: 18px;
        }
        .page-header, .section-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
          flex-wrap: wrap;
        }
        .header-actions, .row-actions, .modal-actions {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .modal-actions { justify-content: flex-end; margin-top: 24px; }
        .back-link {
          border: none;
          background: transparent;
          color: var(--app-accent);
          padding: 0;
          margin-bottom: 8px;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          font-family: inherit;
        }
        .back-link:hover { color: var(--app-accent-hover); }
        .page-title {
          font-size: 17px;
          font-weight: 600;
          color: #2f2f2f;
          margin: 0 0 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle, .section-subtitle, .cell-subtitle {
          color: #787774;
          font-size: 13px;
          margin: 0;
        }
        .section-card, .settings-card {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 20px 24px;
        }
        .section-title {
          margin: 0;
          font-size: 15px;
          font-weight: 600;
          color: #37352f;
        }
        .settings-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 0;
          margin-top: 16px;
        }
        .field-group {
          margin-bottom: 16px;
          padding: 0 6px;
        }
        .field-label {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .field-group input,
        .field-group select {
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
        .toggle-row {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          padding: 0 6px;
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
        .table-shell {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: auto;
          margin-top: 16px;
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
        }
        .data-table tbody tr:last-child td { border-bottom: none; }
        .data-table tbody tr:hover { background: #fafaf9; }
        .stack-cell { display: flex; flex-direction: column; gap: 3px; }
        .cell-title { font-weight: 600; color: #37352f; }
        .status-badge, .role-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 400;
          white-space: nowrap;
        }
        .status-live {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .status-inactive {
          background: #fce8e6;
          color: #c0362c;
        }
        .role-account_owner {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .role-account_admin {
          background: #fef3c7;
          color: #92400e;
        }
        .role-user {
          background: rgba(55,53,47,0.09);
          color: #37352f;
        }
        .actions-column { width: 220px; text-align: center; }
        .notice {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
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
          padding: 28px 18px;
          color: #787774;
          font-size: 13px;
          text-align: center;
        }
        .danger-card {
          border-color: #f0b8b4;
        }
        .danger-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
          margin-top: 16px;
        }
        .danger-item {
          border: 1px solid #f1f1ef;
          border-radius: 8px;
          padding: 18px;
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 16px;
        }
        .danger-item-delete {
          border-color: #f0b8b4;
          background: #fffaf9;
        }
        .danger-copy {
          display: grid;
          gap: 6px;
        }
        .danger-title {
          font-size: 14px;
          font-weight: 600;
          color: #37352f;
        }
        .danger-text {
          font-size: 13px;
          color: #787774;
          line-height: 1.5;
        }
        .modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0,0,0,0.4);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }
        .modal {
          background: #fff;
          border-radius: 8px;
          padding: 28px 32px;
          width: 640px;
          max-width: 92vw;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 8px 32px rgba(0,0,0,0.18);
          font-family: inherit;
        }
        .modal-title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px;
        }
        .modal-narrow {
          width: 520px;
        }
        .modal-body {
          margin: 0 0 18px;
          color: #4b4a46;
          font-size: 14px;
          line-height: 1.55;
        }
        .modal-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 0;
        }
        .modal-field {
          margin-bottom: 16px;
          padding: 0 6px;
        }
        .modal-field.full { grid-column: 1 / -1; }
        .modal-field span {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .modal-field input,
        .modal-field select {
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
        .checkbox-field {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .checkbox-field input {
          width: auto;
        }
        .checkbox-field span {
          margin: 0;
          text-transform: none;
          letter-spacing: 0;
          font-size: 13px;
          font-weight: 500;
        }

        @media (max-width: 1024px) {
          .page-shell { padding: 16px; }
          .settings-grid, .modal-grid { grid-template-columns: 1fr; }
          .danger-grid { grid-template-columns: 1fr; }
          .row-actions, .header-actions { flex-wrap: wrap; }
        }
      `}</style>
    </>
  )
}
