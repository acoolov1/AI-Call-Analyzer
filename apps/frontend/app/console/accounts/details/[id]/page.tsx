'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useSession } from 'next-auth/react'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, ExternalLink, ShieldCheck } from 'lucide-react'
import type { AdminMember, AsteriskServerStatus, AsteriskTenant, AsteriskTenantStatus, PermissionEntry } from '@wisecall/types'
import { useUser } from '@/hooks/use-user'
import { isAdmin, isSuperAdmin } from '@/lib/permissions'
import {
  useAdminAccount,
  useDeactivateAdminAccount,
  useDeleteAdminAccount,
  useReactivateAdminAccount,
  useUpdateAdminAccount,
} from '@/hooks/use-admin-accounts'
import { useAdminMembers } from '@/hooks/use-admin-members'
import { usePermissionsCatalog, useMemberOverrides, useSaveMemberOverrides, useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAsteriskTenant } from '@/hooks/use-asterisk-tenant'
import { TenantScopeProvider } from '@/contexts/TenantScopeContext'
import { getPermissionDisplayLabel, getPermissionModuleLabel } from '@/lib/permission-definitions'
import { formatMemberName, formatRole, getDisplayEmail } from '@/lib/member-display'
import { apiErrorMessage } from '@/lib/api-errors'

const PLANS = ['free', 'starter', 'pro', 'enterprise']

type OverrideState = 'inherit' | 'allow' | 'deny'

function formatDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleDateString() : '—'
}

function healthTone(status: AsteriskServerStatus | AsteriskTenantStatus) {
  if (status === 'online' || status === 'active') return 'status-live'
  if (status === 'offline' || status === 'error') return 'status-inactive'
  return 'status-muted'
}

/** Must sit inside a TenantScopeProvider so the tenant lookup targets the account being viewed. */
function ScopedTenant({ children }: { children: (query: ReturnType<typeof useAsteriskTenant>) => ReactNode }) {
  return <>{children(useAsteriskTenant())}</>
}

export default function ConsoleAccountDetailsPage() {
  const { status } = useSession()
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const accountId = typeof params?.id === 'string' ? params.id : ''

  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const superAdmin = isSuperAdmin(currentUser)
  const can = (key: string) => superAdmin || hasPermission(myPermissions, key)
  const canView = can('accounts.view')
  const canEdit = can('accounts.edit')
  const canDelete = can('accounts.delete')
  const canViewOverrides = can('permissions.view') || can('permissions.edit')
  const canEditOverrides = can('permissions.edit')

  const enabled = isAdmin(currentUser) && canView && !!accountId
  const { data: account, isLoading: isAccountLoading } = useAdminAccount(accountId, { enabled })
  const { data: members = [], isLoading: isMembersLoading } = useAdminMembers(accountId, { enabled })
  const updateAccountMutation = useUpdateAdminAccount(accountId)
  const deactivateAccountMutation = useDeactivateAdminAccount(accountId)
  const reactivateAccountMutation = useReactivateAdminAccount(accountId)
  const deleteAccountMutation = useDeleteAdminAccount(accountId)

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [plan, setPlan] = useState('free')
  const [syncedAccount, setSyncedAccount] = useState<typeof account>(undefined)
  if (account && account !== syncedAccount) {
    setSyncedAccount(account)
    setPlan(account.subscriptionTier || 'free')
  }

  const [statusModalOpen, setStatusModalOpen] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

  const [overridesMember, setOverridesMember] = useState<AdminMember | null>(null)
  const [localOverrides, setLocalOverrides] = useState<Record<string, boolean>>({})
  const { data: permMatrix } = usePermissionsCatalog({ enabled: canViewOverrides })
  const { data: memberOverrides } = useMemberOverrides(accountId, overridesMember?.id || null, {
    enabled: canViewOverrides && !!overridesMember,
  })
  const saveOverridesMutation = useSaveMemberOverrides(accountId)
  const [syncedOverrides, setSyncedOverrides] = useState<typeof memberOverrides>(undefined)
  if (overridesMember && memberOverrides !== syncedOverrides) {
    setSyncedOverrides(memberOverrides)
    setLocalOverrides(Object.fromEntries(
      (memberOverrides || []).filter((ov) => ov.granted !== null).map((ov) => [ov.permissionId, Boolean(ov.granted)])
    ))
  }

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !canView) {
      router.replace('/console/accounts')
    }
  }, [status, isUserLoading, isPermsLoading, canView, router])

  if (status !== 'authenticated' || isUserLoading || !canView) return null

  if (isAccountLoading) {
    return <div className="page-shell"><div className="empty-state">Loading account...</div></div>
  }

  if (!account) {
    return <div className="page-shell"><div className="notice error">Account not found.</div></div>
  }

  const isInactive = account.status === 'inactive'

  const handleSavePlan = async () => {
    try {
      await updateAccountMutation.mutateAsync({ subscriptionTier: plan })
      setNotice({ type: 'success', message: 'Plan updated.' })
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to update plan.') })
    }
  }

  const handleToggleStatus = async () => {
    try {
      if (isInactive) {
        await reactivateAccountMutation.mutateAsync()
        setNotice({ type: 'success', message: 'Account reactivated.' })
      } else {
        await deactivateAccountMutation.mutateAsync()
        setNotice({ type: 'success', message: 'Account deactivated. Users will no longer have app access while the account is inactive.' })
      }
      setStatusModalOpen(false)
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to update account status.') })
    }
  }

  const handleDelete = async () => {
    if (deleteConfirmText.trim() !== account.name) return
    try {
      await deleteAccountMutation.mutateAsync()
      router.push('/console/accounts')
    } catch (error) {
      setDeleteModalOpen(false)
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to delete account.') })
    }
  }

  const openOverrides = (member: AdminMember) => {
    setLocalOverrides({})
    setSyncedOverrides(undefined)
    setOverridesMember(member)
  }

  const overrideState = (permissionId: string): OverrideState =>
    permissionId in localOverrides ? (localOverrides[permissionId] ? 'allow' : 'deny') : 'inherit'

  const cycleOverride = (permissionId: string) => {
    const next = { inherit: 'allow', allow: 'deny', deny: 'inherit' }[overrideState(permissionId)] as OverrideState
    setLocalOverrides((prev) => {
      const copy = { ...prev }
      if (next === 'inherit') delete copy[permissionId]
      else copy[permissionId] = next === 'allow'
      return copy
    })
  }

  const handleSaveOverrides = async () => {
    if (!overridesMember) return
    const overrides: Array<{ permissionId: string; granted: boolean | null }> = [
      ...Object.entries(localOverrides).map(([permissionId, granted]) => ({ permissionId, granted })),
      ...(memberOverrides || [])
        .filter((ov) => !(ov.permissionId in localOverrides))
        .map((ov) => ({ permissionId: ov.permissionId, granted: null })),
    ]
    try {
      if (overrides.length > 0) {
        await saveOverridesMutation.mutateAsync({ userId: overridesMember.id, overrides })
      }
      setOverridesMember(null)
      setNotice({ type: 'success', message: `Permissions updated for ${formatMemberName(overridesMember)}.` })
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to save permission overrides.') })
    }
  }

  const renderTenant = (tenant: AsteriskTenant | null, isLoading: boolean) => {
    if (isLoading) return <div className="empty-state">Loading tenant...</div>
    if (!tenant) {
      return (
        <div className="notice error">
          This account has no Asterisk tenant. Tenants are created with the account when its server is reachable.
        </div>
      )
    }
    return (
      <div className="detail-grid">
        <div className="detail-item">
          <span className="field-label">Status</span>
          {healthBadge(tenant.status)}
        </div>
        <div className="detail-item">
          <span className="field-label">Tenant code</span>
          <span className="mono">{tenant.tenantCode}</span>
        </div>
        <div className="detail-item">
          <span className="field-label">SIP domain</span>
          <span className="mono">{tenant.domain}</span>
        </div>
        <div className="detail-item">
          <span className="field-label">Context prefix</span>
          <span className="mono">{tenant.contextPrefix}</span>
        </div>
        <div className="detail-item">
          <span className="field-label">Server</span>
          <span className="inline-row">
            {tenant.server?.name || '—'}
            {tenant.server && healthBadge(tenant.server.status)}
          </span>
        </div>
        <div className="detail-item">
          <span className="field-label">Asterisk version</span>
          <span className="mono">{tenant.server?.asteriskVersion || 'unknown'}</span>
        </div>
      </div>
    )
  }

  const healthBadge = (status: AsteriskServerStatus | AsteriskTenantStatus) => (
    <span className={`status-badge ${healthTone(status)}`}>{status.charAt(0).toUpperCase() + status.slice(1)}</span>
  )

  const groupedPermissions: Array<[string, PermissionEntry[]]> = Object.entries(
    (permMatrix?.permissions || [])
      .filter((perm) => perm.category === 'client')
      .reduce<Record<string, PermissionEntry[]>>((groups, perm) => {
        const moduleKey = perm.key.split('.')[0]
        ;(groups[moduleKey] ||= []).push(perm)
        return groups
      }, {})
  )

  return (
    <>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <button type="button" className="back-link" onClick={() => router.push('/console/accounts')}>
              <ArrowLeft size={15} />
              Back to Accounts
            </button>
            <h1 className="page-title">{account.name}</h1>
            <p className="page-subtitle">Platform administration for this account. Day-to-day settings live in its workspace.</p>
          </div>
          <div className="header-actions">
            <a className="ghost-btn" href={`/console/accounts/${account.id}`} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={15} />
              Open Workspace
            </a>
          </div>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.message}</div>}

        <div className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Summary</h2>
              <p className="section-subtitle">Ownership, plan, and size of this account.</p>
            </div>
          </div>
          <div className="detail-grid">
            <div className="detail-item">
              <span className="field-label">Status</span>
              <span className={`status-badge ${isInactive ? 'status-inactive' : 'status-live'}`}>{isInactive ? 'Inactive' : 'Active'}</span>
            </div>
            <div className="detail-item">
              <span className="field-label">Owner</span>
              {account.owner ? (
                <span className="stack-cell">
                  <span>{formatMemberName(account.owner)}</span>
                  <span className="cell-subtitle">{getDisplayEmail(account.owner.email) || 'No portal email'}</span>
                </span>
              ) : (
                <span className="cell-subtitle">No owner</span>
              )}
            </div>
            <div className="detail-item">
              <span className="field-label">Users</span>
              <span>{account.memberCount}</span>
            </div>
            <div className="detail-item">
              <span className="field-label">Sites</span>
              <span>{account.siteCount}</span>
            </div>
            <div className="detail-item">
              <span className="field-label">Created</span>
              <span>{formatDate(account.createdAt)}</span>
            </div>
            <div className="detail-item">
              <span className="field-label">Plan</span>
              {canEdit ? (
                <span className="inline-row">
                  <select value={plan} onChange={(event) => setPlan(event.target.value)}>
                    {PLANS.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={plan === account.subscriptionTier || updateAccountMutation.isPending}
                    onClick={handleSavePlan}
                  >
                    {updateAccountMutation.isPending ? 'Saving...' : 'Save'}
                  </button>
                </span>
              ) : (
                <span>{account.subscriptionTier}</span>
              )}
            </div>
          </div>
        </div>

        <div className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Phone System</h2>
              <p className="section-subtitle">The Asterisk tenant this account runs on.</p>
            </div>
          </div>
          <TenantScopeProvider accountId={account.id}>
            <ScopedTenant>{({ data, isLoading }) => renderTenant(data?.tenant ?? null, isLoading)}</ScopedTenant>
          </TenantScopeProvider>
        </div>

        {canViewOverrides && (
          <div className="section-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">Member Permissions</h2>
                <p className="section-subtitle">Allow or deny individual permissions on top of each member&apos;s role, for this account only.</p>
              </div>
            </div>
            <div className="table-shell">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th className="actions-column">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <tr key={member.id}>
                      <td>
                        <div className="stack-cell">
                          <span className="cell-title">{formatMemberName(member)}</span>
                          <span className="cell-subtitle">{getDisplayEmail(member.email) || 'App access disabled'}</span>
                        </div>
                      </td>
                      <td><span className={`role-badge role-${member.role}`}>{formatRole(member.role)}</span></td>
                      <td className="actions-column">
                        <button type="button" className="icon-action" onClick={() => openOverrides(member)}>
                          <ShieldCheck size={15} />
                          Permissions
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!isMembersLoading && members.length === 0 && <div className="empty-state">No users in this account.</div>}
            </div>
          </div>
        )}

        {(canEdit || canDelete) && (
          <div className="section-card danger-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">Account Access & Deletion</h2>
                <p className="section-subtitle">Deactivate this account temporarily or permanently delete it with all tenant data.</p>
              </div>
            </div>
            <div className="danger-grid">
              {canEdit && (
                <div className="danger-item">
                  <div className="danger-copy">
                    <div className="danger-title">{isInactive ? 'Reactivate Account' : 'Deactivate Account'}</div>
                    <div className="danger-text">
                      {isInactive
                        ? 'Restore app access for this account\'s users without changing any saved data.'
                        : 'Block this account\'s users from the app while keeping all account data intact.'}
                    </div>
                  </div>
                  <button type="button" className="ghost-btn" onClick={() => setStatusModalOpen(true)}>
                    {isInactive ? 'Reactivate Account' : 'Deactivate Account'}
                  </button>
                </div>
              )}
              {canDelete && (
                <div className="danger-item danger-item-delete">
                  <div className="danger-copy">
                    <div className="danger-title">Delete Account Permanently</div>
                    <div className="danger-text">
                      Removes the Asterisk tenant, then all users, sites, extensions, devices, and call data. This cannot be undone.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="delete-btn"
                    onClick={() => {
                      setDeleteConfirmText('')
                      setDeleteModalOpen(true)
                    }}
                  >
                    Delete Account
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {overridesMember && (
          <div className="modal-overlay" onClick={() => setOverridesMember(null)}>
            <div className="modal" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">Permissions for {formatMemberName(overridesMember)}</div>
              <p className="modal-body">
                Role: {formatRole(overridesMember.role)}. Click an override to cycle Inherit, Allow, and Deny.
                {Object.keys(localOverrides).length > 0 ? ` ${Object.keys(localOverrides).length} override(s) set.` : ' Inheriting role defaults.'}
              </p>
              <div className="overrides-table-shell">
                <table className="overrides-table">
                  <thead>
                    <tr>
                      <th>Module</th>
                      <th>Permission</th>
                      <th className="override-col">Override</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedPermissions.map(([, perms]) =>
                      perms.map((perm, index) => {
                        const state = overrideState(perm.id)
                        return (
                          <tr key={perm.id}>
                            {index === 0 && (
                              <td rowSpan={perms.length} className="override-module-cell">{getPermissionModuleLabel(perm.key)}</td>
                            )}
                            <td>{getPermissionDisplayLabel(perm.key)}</td>
                            <td className="override-col">
                              <button
                                type="button"
                                className={`override-btn override-${state}`}
                                disabled={!canEditOverrides}
                                onClick={() => cycleOverride(perm.id)}
                              >
                                {state === 'inherit' ? 'Inherit' : state === 'allow' ? 'Allow' : 'Deny'}
                              </button>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setOverridesMember(null)}>
                  {canEditOverrides ? 'Cancel' : 'Close'}
                </button>
                {canEditOverrides && (
                  <button type="button" className="primary-btn" disabled={saveOverridesMutation.isPending} onClick={handleSaveOverrides}>
                    {saveOverridesMutation.isPending ? 'Saving...' : 'Save Permissions'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {statusModalOpen && (
          <div className="modal-overlay" onClick={() => setStatusModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">{isInactive ? 'Reactivate Account' : 'Deactivate Account'}</div>
              <p className="modal-body">
                {isInactive
                  ? `Reactivate ${account.name} and restore app access for users whose personal app access is enabled?`
                  : `Deactivate ${account.name}? Users will be blocked from the app until the account is reactivated.`}
              </p>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setStatusModalOpen(false)}>Cancel</button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={deactivateAccountMutation.isPending || reactivateAccountMutation.isPending}
                  onClick={handleToggleStatus}
                >
                  {isInactive
                    ? (reactivateAccountMutation.isPending ? 'Reactivating...' : 'Reactivate')
                    : (deactivateAccountMutation.isPending ? 'Deactivating...' : 'Deactivate')}
                </button>
              </div>
            </div>
          </div>
        )}

        {deleteModalOpen && (
          <div className="modal-overlay" onClick={() => setDeleteModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">Delete Account Permanently</div>
              <p className="modal-body">
                Delete <strong>{account.name}</strong> and all of its users, sites, extensions, devices, and call data. This cannot be undone.
              </p>
              <label className="modal-field">
                <span>Type the account name to confirm</span>
                <input value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} placeholder={account.name} />
              </label>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setDeleteModalOpen(false)}>Cancel</button>
                <button
                  type="button"
                  className="delete-btn"
                  disabled={deleteAccountMutation.isPending || deleteConfirmText.trim() !== account.name}
                  onClick={handleDelete}
                >
                  {deleteAccountMutation.isPending ? 'Deleting...' : 'Delete Account'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <style jsx>{`
        .page-shell { width: 100%; padding: 18px 32px 32px; display: grid; gap: 18px; font-family: inherit; }
        .page-header, .section-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
        .header-actions, .modal-actions, .inline-row { display: flex; align-items: center; gap: 10px; }
        .modal-actions { justify-content: flex-end; margin-top: 24px; }
        .back-link {
          border: none; background: transparent; color: var(--app-accent); padding: 0; margin-bottom: 8px;
          display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; cursor: pointer; font-family: inherit;
        }
        .back-link:hover { color: var(--app-accent-hover); }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin: 0 0 4px; letter-spacing: -0.2px; }
        .page-subtitle, .section-subtitle, .cell-subtitle { color: #787774; font-size: 13px; margin: 0; }
        .section-card { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; padding: 20px 24px; }
        .section-title { margin: 0; font-size: 15px; font-weight: 600; color: #37352f; }
        .detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 18px; margin-top: 16px; }
        .detail-item { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: #37352f; }
        .field-label { font-size: 11px; font-weight: 600; color: #787774; text-transform: uppercase; letter-spacing: 0.4px; }
        .mono { font-family: monospace; }
        .detail-item select {
          border: 1px solid #e9e9e7; border-radius: 6px; padding: 7px 10px; background: #fff;
          font-size: 13px; color: #37352f; font-family: inherit;
        }
        .primary-btn {
          padding: 8px 18px; background: var(--app-accent); color: #fff; border: none; border-radius: 7px; font-size: 13px;
          font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; gap: 6px;
        }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn, .icon-action {
          padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer;
          color: #37352f; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; gap: 6px; text-decoration: none;
        }
        .ghost-btn:hover:not(:disabled), .icon-action:hover:not(:disabled) { background: #f7f6f3; }
        .delete-btn {
          padding: 8px 16px; border: 1px solid #f0b8b4; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer;
          color: #c0362c; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; gap: 6px;
        }
        .delete-btn:hover:not(:disabled) { background: #fce8e6; }
        .delete-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .table-shell { border: 1px solid #e9e9e7; border-radius: 8px; overflow: auto; margin-top: 16px; }
        .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .data-table th {
          text-align: left; padding: 10px 14px; font-weight: 600; color: #787774; font-size: 11px; text-transform: uppercase;
          letter-spacing: 0.5px; border-bottom: 1px solid #e9e9e7; background: #fafaf9; white-space: nowrap;
        }
        .data-table td { padding: 10px 14px; border-bottom: 1px solid #f1f1ef; color: #37352f; }
        .data-table tbody tr:last-child td { border-bottom: none; }
        .actions-column { width: 160px; text-align: center; }
        .stack-cell { display: flex; flex-direction: column; gap: 3px; }
        .cell-title { font-weight: 600; color: #37352f; }
        .status-badge, .role-badge {
          display: inline-flex; align-items: center; width: fit-content; padding: 2px 8px; border-radius: 3px; font-size: 12px; white-space: nowrap;
        }
        .status-live, .role-account_owner { background: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .status-inactive { background: #fce8e6; color: #c0362c; }
        .status-muted, .role-user { background: rgba(55,53,47,0.09); color: #37352f; }
        .role-account_admin { background: #fef3c7; color: #92400e; }
        .danger-card { border-color: #f0b8b4; }
        .danger-grid { display: grid; gap: 14px; margin-top: 8px; }
        .danger-item {
          display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding: 16px 0; border-top: 1px solid #f1f1ef;
        }
        .danger-item:first-child { border-top: none; padding-top: 0; }
        .danger-copy { display: grid; gap: 4px; }
        .danger-title { font-size: 13px; font-weight: 600; color: #37352f; }
        .danger-item-delete .danger-title { color: #c0362c; }
        .danger-text { font-size: 13px; color: #787774; line-height: 1.5; max-width: 560px; }
        .notice { padding: 10px 16px; border-radius: 8px; font-size: 13px; }
        .notice.success { background: #dbf5e0; color: #1a7f37; border: 1px solid #a3d9b1; }
        .notice.error { background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .empty-state { padding: 28px 18px; color: #787774; font-size: 13px; text-align: center; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal {
          background: #fff; border-radius: 8px; padding: 28px 32px; width: 640px; max-width: 92vw; max-height: 90vh;
          overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18);
        }
        .modal.modal-narrow { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 16px; }
        .modal-body { margin: 0 0 16px; color: #37352f; font-size: 14px; line-height: 1.6; }
        .modal-field span {
          display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px;
        }
        .modal-field input {
          width: 100%; border: 1px solid #e9e9e7; border-radius: 6px; padding: 9px 12px; font-size: 13px; box-sizing: border-box; font-family: inherit;
        }
        .overrides-table-shell { border: 1px solid #e9e9e7; border-radius: 6px; overflow: auto; max-height: 420px; }
        .overrides-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .overrides-table th {
          text-align: left; padding: 8px 12px; font-weight: 600; color: #787774; font-size: 10px; text-transform: uppercase;
          letter-spacing: 0.5px; border-bottom: 1px solid #e9e9e7; background: #fafaf9; position: sticky; top: 0; z-index: 1;
        }
        .overrides-table td { padding: 6px 12px; border-bottom: 1px solid #f1f1ef; color: #37352f; vertical-align: middle; }
        .overrides-table tbody tr:last-child td { border-bottom: none; }
        .override-module-cell { font-weight: 600; border-right: 1px solid #f1f1ef; }
        .override-col { width: 90px; text-align: center; }
        .override-btn {
          padding: 3px 10px; border-radius: 4px; font-size: 11px; font-weight: 500; cursor: pointer;
          font-family: inherit; border: 1px solid transparent; min-width: 60px;
        }
        .override-btn:disabled { cursor: default; }
        .override-inherit { background: rgba(55,53,47,0.06); color: #787774; border-color: #d7d5d1; }
        .override-allow { background: #dbf5e0; color: #1a7f37; border-color: #a3d9b1; }
        .override-deny { background: #fce8e6; color: #c0362c; border-color: #f0b8b4; }
        @media (max-width: 1024px) { .page-shell { padding: 16px; } }
      `}</style>
    </>
  )
}
