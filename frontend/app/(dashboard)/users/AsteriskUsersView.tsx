'use client'

// -----------------------------------------------------------------------------------------
// Users page — native Asterisk accounts.
//
// Rendered by app/(dashboard)/users/page.tsx for accounts whose pbx_platform is 'asterisk'.
// It mirrors the FreePBX Users UI exactly (same table, same create/edit modal, same CSS) and
// reuses the SAME core identity backend (account members live in the core Supabase DB — name,
// email, role, status, site, timezone, app/portal access are platform identity, not PBX
// data, so they are shared by both PBX types and never duplicated).
//
// The only Asterisk-specific part is the derived "Extension" and "Devices" columns: for an
// Asterisk account a user's extensions live in wisecall_asterisk (asterisk_extensions, keyed
// by assigned_user_id) with their SIP devices, instead of the core user_extensions/devices
// tables FreePBX syncs into. We read the tenant's extensions once (useAsteriskExtensions) and
// map them to users by assigned_user_id on the client — no extra backend needed.
// -----------------------------------------------------------------------------------------

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { getCommonTimezones } from '@/lib/timezone'
import {
  usePrimaryAccountMembers,
  useCreateAdminMember,
  useUpdateAdminMember,
  useDeleteAdminMember,
  type AdminMember,
  type AdminMemberRole,
} from '@/hooks/use-admin-members'
import { useAdminSites } from '@/hooks/use-admin-sites'
import {
  useAccountPrimaryMembers,
  useAccountUserSites,
  useCreateAccountUser,
  useUpdateAccountUser,
  useDeleteAccountUser,
} from '@/hooks/use-account-management'
import { useAsteriskExtensions } from '@/hooks/use-asterisk-extensions'
import type { AsteriskExtension } from '@/lib/asterisk'
import { PenSquare, Trash, CheckSquare2, Square } from 'lucide-react'

const ROLE_LABELS: Record<string, string> = {
  account_owner: 'Owner',
  account_admin: 'Admin',
  user: 'User',
}

function formatRole(role: string) {
  return ROLE_LABELS[role] || role
}

function apiErrorMessage(e: unknown, fallback = 'Request failed.') {
  const v = e as { response?: { data?: { error?: string; message?: string } }; message?: string }
  return v?.response?.data?.error || v?.response?.data?.message || v?.message || fallback
}

function isPlaceholderPortalEmail(value: string) {
  return String(value || '').trim().toLowerCase().endsWith('@portal-disabled.wisecall.invalid')
}

function getDisplayEmail(value: string) {
  return isPlaceholderPortalEmail(value) ? '' : String(value || '').trim()
}

interface UserForm {
  firstName: string
  lastName: string
  email: string
  role: AdminMemberRole
  status: string
  siteId: string
  timezone: string
  canUseApp: boolean
}

const emptyForm: UserForm = {
  firstName: '',
  lastName: '',
  email: '',
  role: 'user',
  status: 'active',
  siteId: '',
  timezone: 'UTC',
  canUseApp: true,
}

export default function AsteriskUsersView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isPlatformAdmin = isSuperAdmin(currentUser)
  const isAllowed = isPlatformAdmin || hasPermission(myPermissions, 'users.view')
  const canEdit = hasPermission(myPermissions, 'users.edit')
  const canDelete = hasPermission(myPermissions, 'users.delete')

  const { selectedAccountId } = useAdminUser()
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const targetAccountId = effectiveAccountId
  const timezones = useMemo(() => getCommonTimezones(), [])

  // Identity (core Supabase): super-admins use the admin-members API; account users use the
  // account-scoped API. Both honor the selected account so impersonation works correctly.
  const adminMembersQuery = usePrimaryAccountMembers(targetAccountId, {
    enabled: !!targetAccountId && isPlatformAdmin,
  })
  const accountMembersQuery = useAccountPrimaryMembers(targetAccountId, {
    enabled: !!targetAccountId && !isPlatformAdmin,
  })
  const adminSitesQuery = useAdminSites(targetAccountId, {
    enabled: !!targetAccountId && isPlatformAdmin,
  })
  const accountSitesQuery = useAccountUserSites(targetAccountId, {
    enabled: !!targetAccountId && !isPlatformAdmin,
  })

  const members = isPlatformAdmin ? (adminMembersQuery.data || []) : (accountMembersQuery.data || [])
  const sites = isPlatformAdmin ? (adminSitesQuery.data || []) : (accountSitesQuery.data || [])
  const isLoading = isPlatformAdmin ? adminMembersQuery.isLoading : accountMembersQuery.isLoading
  const listError = isPlatformAdmin ? adminMembersQuery.error : accountMembersQuery.error

  // Asterisk-specific: the tenant's extensions (with devices), mapped to users by assignee.
  const { data: asteriskData } = useAsteriskExtensions({ enabled: isAllowed })
  const extensionsByUser = useMemo(() => {
    const map = new Map<string, AsteriskExtension[]>()
    for (const ext of asteriskData?.extensions || []) {
      if (!ext.assignedUserId) continue
      const list = map.get(ext.assignedUserId) || []
      list.push(ext)
      map.set(ext.assignedUserId, list)
    }
    return map
  }, [asteriskData])

  const adminCreateMutation = useCreateAdminMember(targetAccountId || '')
  const accountCreateMutation = useCreateAccountUser(targetAccountId || '')
  const [editingUserId, setEditingUserId] = useState('')
  const adminUpdateMutation = useUpdateAdminMember(targetAccountId || '', editingUserId || 'pending')
  const accountUpdateMutation = useUpdateAccountUser(editingUserId || 'pending', targetAccountId || '')
  const adminDeleteMutation = useDeleteAdminMember(targetAccountId || '')
  const accountDeleteMutation = useDeleteAccountUser(targetAccountId || '')
  const createMutation = isPlatformAdmin ? adminCreateMutation : accountCreateMutation
  const updateMutation = isPlatformAdmin ? adminUpdateMutation : accountUpdateMutation
  const deleteMutation = isPlatformAdmin ? adminDeleteMutation : accountDeleteMutation

  const [editTarget, setEditTarget] = useState<AdminMember | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [form, setForm] = useState<UserForm>(emptyForm)

  const showModal = isCreating || editTarget !== null

  const defaultSiteId = useMemo(() => {
    return sites.find((s) => s.isPrimary)?.id || sites[0]?.id || ''
  }, [sites])

  const siteNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const site of sites) map.set(site.id, site.name)
    return map
  }, [sites])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleOpenCreate = useCallback(() => {
    const defaultSiteTimezone = sites.find((site) => site.id === defaultSiteId)?.timezone || 'UTC'
    setForm({ ...emptyForm, siteId: defaultSiteId, timezone: defaultSiteTimezone })
    setEditingUserId('')
    setModalError(null)
    setIsCreating(true)
  }, [defaultSiteId, sites])

  const handleOpenEdit = useCallback((member: AdminMember) => {
    setModalError(null)
    setEditingUserId(member.id)
    setForm({
      firstName: member.firstName || '',
      lastName: member.lastName || '',
      email: getDisplayEmail(member.email),
      role: member.role,
      status: member.status || 'active',
      siteId: member.siteId || defaultSiteId,
      timezone: member.timezone || 'UTC',
      canUseApp: member.canUseApp,
    })
    setEditTarget(member)
  }, [defaultSiteId])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
    setEditingUserId('')
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!isCreating && !editTarget) return

    if (isCreating && form.canUseApp && !form.email.trim()) {
      setModalError('Email is required when App access is enabled.')
      return
    }

    setIsSaving(true)
    try {
      if (editTarget) {
        await updateMutation.mutateAsync({
          email: form.email.trim() || undefined,
          firstName: form.firstName.trim() || undefined,
          lastName: form.lastName.trim() || undefined,
          timezone: form.timezone,
          role: form.role,
          status: form.status,
          siteId: form.siteId || null,
          canUseApp: form.canUseApp,
        })
        setNotification({ type: 'success', message: 'User updated.' })
      } else {
        await createMutation.mutateAsync({
          firstName: form.firstName.trim() || undefined,
          lastName: form.lastName.trim() || undefined,
          email: form.email.trim() || undefined,
          timezone: form.timezone,
          role: form.role,
          siteId: form.siteId || null,
          canUseApp: form.canUseApp,
        })
        setNotification({ type: 'success', message: 'User created.' })
      }
      handleCloseModal()
    } catch (e) {
      setModalError(apiErrorMessage(e, 'Failed to save user.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async (member: AdminMember) => {
    if (member.role === 'account_owner') {
      setNotification({ type: 'error', message: 'Transfer ownership before deleting the account owner.' })
      return
    }
    const memberLabel = getDisplayEmail(member.email) || [member.firstName, member.lastName].filter(Boolean).join(' ').trim() || 'this user'
    if (!window.confirm(`Delete ${memberLabel}? This also removes their call records.`)) return
    try {
      await deleteMutation.mutateAsync(member.id)
      setNotification({ type: 'success', message: `${memberLabel} deleted.` })
    } catch (e) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete user.') })
    }
  }, [deleteMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) router.replace('/home')
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load users.') : null

  return (
    <DashboardLayout>
      <div className="users-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Users</h1>
            <p className="page-subtitle">
              {members.length > 0 ? `${members.length} user${members.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && (
              <button className="primary-btn" onClick={handleOpenCreate}>New</button>
            )}
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>{notification.message}</div>
        )}

        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !members.length ? (
          <div className="loading-state">Loading users...</div>
        ) : members.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No users found.</p>
            <p className="empty-hint">Add a user to this account to get started.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="users-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Status</th>
                  <th>Role</th>
                  <th>Extension</th>
                  <th>Devices</th>
                  <th>Site</th>
                  <th style={{ textAlign: 'center', width: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const fullName = [member.firstName, member.lastName].filter(Boolean).join(' ').trim()
                  const siteName = member.siteId ? (siteNameById.get(member.siteId) || member.siteName || 'Unknown') : (member.siteName || 'Unassigned')
                  const isActive = (member.status || 'active') === 'active'
                  const userExtensions = extensionsByUser.get(member.id) || []
                  const extDisplay = userExtensions.length
                    ? userExtensions.map((e) => e.extension).join(', ')
                    : '\u2014'
                  const deviceDisplay = userExtensions
                    .flatMap((e) => (e.devices || []).map((d) => (d.label ? `${d.label} (${d.sipUsername})` : d.sipUsername)))
                  return (
                    <tr key={member.id} className={!isActive ? 'row-inactive' : ''}>
                      <td>
                        <div className="identity-cell">
                          <span className="identity-name">{fullName || getDisplayEmail(member.email) || 'No portal email'}</span>
                          {fullName && <span className="identity-email">{getDisplayEmail(member.email) || 'App access disabled'}</span>}
                        </div>
                      </td>
                      <td>
                        <span className={`status-badge ${isActive ? 'status-active' : 'status-inactive'}`}>
                          {isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <span className={`role-badge role-${member.role}`}>{formatRole(member.role)}</span>
                      </td>
                      <td className="ext-cell">{extDisplay}</td>
                      <td className="device-cell">
                        {deviceDisplay.length ? (
                          <div className="device-list">
                            {deviceDisplay.map((label, i) => (
                              <span key={i}>{label}</span>
                            ))}
                          </div>
                        ) : '\u2014'}
                      </td>
                      <td className="text-cell">{siteName}</td>
                      <td>
                        <div className="actions-cell">
                          {canEdit && (
                            <button className="icon-action" onClick={() => handleOpenEdit(member)} title="Edit user">
                              <PenSquare size={13} />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              className="icon-action delete"
                              onClick={() => handleDelete(member)}
                              disabled={deleteMutation.isPending || member.role === 'account_owner'}
                              title={member.role === 'account_owner' ? 'Transfer ownership first' : 'Delete user'}
                            >
                              <Trash size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{isCreating ? 'New User' : 'Edit User'}</h2>

            {modalError && (
              <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>
            )}

            <div className="modal-field">
              <label>First Name</label>
              <input
                type="text"
                className="text-input"
                value={form.firstName}
                onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))}
                autoFocus
              />
            </div>

            <div className="modal-field">
              <label>Last Name</label>
              <input
                type="text"
                className="text-input"
                value={form.lastName}
                onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))}
              />
            </div>

            <div className="modal-field">
              <label>Role</label>
              <select
                className="text-input"
                value={form.role}
                disabled={editTarget !== null && editTarget.role === 'account_owner'}
                onChange={(e) => setForm((p) => ({ ...p, role: e.target.value as AdminMemberRole }))}
              >
                {form.role === 'account_owner' && <option value="account_owner">Owner</option>}
                <option value="account_admin">Admin</option>
                <option value="user">User</option>
              </select>
            </div>

            <div className="modal-field">
              <label>Status</label>
              <select
                className="text-input"
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            <div className="modal-field">
              <label>Email {form.canUseApp ? '*' : '(optional)'}</label>
              <input
                type="email"
                className="text-input"
                value={form.email}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                placeholder={form.canUseApp ? 'name@example.com' : 'Only required for portal access'}
              />
            </div>

            <div className="modal-field">
              <label>Site</label>
              <select
                className="text-input"
                value={form.siteId}
                onChange={(e) => {
                  const siteId = e.target.value
                  const siteTimezone = sites.find((site) => site.id === siteId)?.timezone || 'UTC'
                  setForm((p) => ({ ...p, siteId, timezone: siteTimezone }))
                }}
              >
                <option value="">Select a site...</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}{site.isPrimary ? ' (Primary)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Timezone</label>
              <select
                className="text-input"
                value={form.timezone}
                onChange={(e) => setForm((p) => ({ ...p, timezone: e.target.value }))}
              >
                {timezones.map((timezone) => (
                  <option key={timezone.value} value={timezone.value}>
                    {timezone.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <div
                className="check-row"
                onClick={() => setForm((p) => ({ ...p, canUseApp: !p.canUseApp }))}
              >
                <button type="button" className={`icon-action bulk-check ${form.canUseApp ? 'bulk-check-selected' : ''}`}>
                  {form.canUseApp ? <CheckSquare2 size={15} /> : <Square size={15} />}
                </button>
                <span>App access</span>
              </div>
              <div className="field-caption">
                {form.canUseApp
                  ? (
                    editTarget
                      ? 'App access requires a real email. If this user never had portal access, adding an email lets you enable and invite them cleanly.'
                      : 'Creating this user will send a portal invite so they can set their own password.'
                  )
                  : 'Email is optional while App access is disabled. You can add, edit, or clear it freely until portal access is enabled.'}
              </div>
            </div>

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>Cancel</button>
              {canEdit && (
                <button className="primary-btn" disabled={isSaving} onClick={handleSave}>
                  {isSaving ? 'Saving...' : (isCreating ? (form.canUseApp ? 'Create & Invite User' : 'Create User') : 'Save Changes')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .users-container { width: 100%; padding: 18px 32px 32px; font-family: inherit; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; }
        .header-actions { display: flex; gap: 10px; flex-shrink: 0; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .primary-btn { padding: 8px 18px; background: var(--app-accent); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .notification { padding: 10px 16px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
        .notification.success { background: #dbf5e0; color: #1a7f37; border: 1px solid #a3d9b1; }
        .notification.error { background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .loading-state { text-align: center; padding: 48px 0; color: #787774; font-size: 14px; }
        .empty-state { text-align: center; padding: 48px 0; color: #787774; }
        .empty-state p { margin: 0 0 6px; font-size: 14px; }
        .empty-hint { font-size: 13px; color: #a5a5a0; }
        .table-wrap { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: auto; }
        .users-table { width: 100%; border-collapse: collapse; font-size: 13px; font-family: inherit; }
        .users-table th { text-align: left; padding: 10px 14px; font-weight: 600; color: #787774; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e9e9e7; background: #fafaf9; white-space: nowrap; }
        .users-table td { padding: 10px 14px; border-bottom: 1px solid #f1f1ef; color: #37352f; }
        .users-table tbody tr:last-child td { border-bottom: none; }
        .users-table tbody tr:hover { background: #fafaf9; }
        .identity-cell { display: flex; flex-direction: column; gap: 1px; }
        .identity-name { font-weight: 500; color: #37352f; }
        .identity-email { font-size: 12px; color: #787774; }
        .role-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 3px; font-size: 12px; font-weight: 400; white-space: nowrap; line-height: 1.4; border: none; background-color: rgba(55, 53, 47, 0.09); color: #37352f; }
        .role-badge.role-account_owner { background-color: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .role-badge.role-account_admin { background: #fef3c7; color: #92400e; }
        .status-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 3px; font-size: 12px; font-weight: 400; white-space: nowrap; line-height: 1.4; border: none; }
        .status-badge.status-active { background-color: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .status-badge.status-inactive { background-color: rgba(55, 53, 47, 0.09); color: #37352f; }
        .row-inactive { opacity: 0.55; }
        .text-cell { font-size: 12px; white-space: nowrap; }
        .ext-cell { font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .device-cell { font-size: 12px; max-width: 260px; }
        .device-list { display: flex; flex-direction: column; gap: 2px; }
        .device-list span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .actions-cell { display: flex; align-items: center; justify-content: center; gap: 1px; }
        .icon-action { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #5f5e59; cursor: pointer; transition: background 0.15s, color 0.15s; }
        .icon-action:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .icon-action.delete:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .icon-action:disabled { opacity: 0.35; cursor: not-allowed; }
        .check-row { display: flex; align-items: center; gap: 4px; cursor: pointer; font-size: 13px; color: #37352f; }
        .bulk-check { padding: 4px; color: #787774; }
        .bulk-check:hover { color: var(--app-accent); }
        .bulk-check.bulk-check-selected { color: var(--app-accent); }
        .field-caption { margin-top: 8px; font-size: 12px; line-height: 1.5; color: #787774; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 480px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18); font-family: inherit; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-field { margin-bottom: 16px; }
        .modal-field label { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .text-input { width: 100%; border: 1px solid #e9e9e7; border-radius: 7px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .text-input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }
        .text-input:disabled { background: #f7f6f3; color: #787774; cursor: not-allowed; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
      `}</style>
    </DashboardLayout>
  )
}
