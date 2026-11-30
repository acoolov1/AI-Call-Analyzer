'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useParams, useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useAdminUser } from '@/contexts/AdminUserContext'
import {
  useAdminAccount,
  useUpdateAdminAccount,
  useDeactivateAdminAccount,
  useReactivateAdminAccount,
  useDeleteAdminAccount,
} from '@/hooks/use-admin-accounts'
import { useAdminSites, useCreateAdminSite, useUpdateAdminSite, type AdminSite } from '@/hooks/use-admin-sites'
import {
  useAdminMembers,
  useCreateAdminMember,
  useDeleteAdminMember,
  useSendAdminMemberPortalInvite,
  useTransferAdminOwnership,
  useUpdateAdminMember,
  type AdminMember,
} from '@/hooks/use-admin-members'
import { ArrowLeft, PenSquare, Settings, Trash2, UserRound, CheckSquare2, Square, ChevronDown } from 'lucide-react'
import {
  usePermissionsCatalog,
  useUserOverrides,
  useSaveUserOverrides,
  useMyPermissions,
  hasPermission,
  type PermissionEntry,
} from '@/hooks/use-permissions'
import { getPermissionDisplayLabel, getPermissionModuleLabel } from '@/lib/permission-definitions'
import { getCommonTimezones } from '@/lib/timezone'

const ROLE_LABELS: Record<string, string> = {
  account_owner: 'Owner',
  account_admin: 'Admin',
  user: 'User',
}

function formatRole(role: string) {
  return ROLE_LABELS[role] || role
}

function apiErrorMessage(error: any, fallback = 'Request failed.') {
  return error?.response?.data?.message || error?.response?.data?.error || error?.message || fallback
}

function isPlaceholderPortalEmail(value: string) {
  return String(value || '').trim().toLowerCase().endsWith('@portal-disabled.wisecall.invalid')
}

function getDisplayEmail(value: string) {
  return isPlaceholderPortalEmail(value) ? '' : String(value || '').trim()
}

type SiteFormState = {
  name: string
  timezone: string
  status: string
  isPrimary: boolean
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
  callerIdName: string
  callerIdNumber: string
}

type MemberFormState = {
  firstName: string
  lastName: string
  email: string
  role: 'account_owner' | 'account_admin' | 'user'
  siteId: string
  timezone: string
  canUseApp: boolean
}

const emptySiteForm: SiteFormState = {
  name: '',
  timezone: 'UTC',
  status: 'active',
  isPrimary: false,
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: '',
  callerIdName: '',
  callerIdNumber: '',
}

const emptyMemberForm: MemberFormState = {
  firstName: '',
  lastName: '',
  email: '',
  role: 'user',
  siteId: '',
  timezone: 'UTC',
  canUseApp: true,
}

export default function AdminAccountDetailPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'accounts.edit')
  const canDelete = hasPermission(myPermissions, 'accounts.delete')
  const canViewPermissionsAdmin = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'permissions.view') || hasPermission(myPermissions, 'permissions.edit')
  const canEditPermissionsAdmin = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'permissions.edit')
  const timezones = getCommonTimezones()
  const router = useRouter()
  const params = useParams<{ accountId: string }>()
  const accountId = typeof params?.accountId === 'string' ? params.accountId : ''
  const { selectUser, clearSelection } = useAdminUser()

  const { data: account, isLoading: accountLoading } = useAdminAccount(accountId, { enabled: isSuperAdmin(currentUser) && !!accountId })
  const { data: sites = [], isLoading: sitesLoading } = useAdminSites(accountId, { enabled: isSuperAdmin(currentUser) && !!accountId })
  const { data: members = [], isLoading: membersLoading } = useAdminMembers(accountId, { enabled: isSuperAdmin(currentUser) && !!accountId })

  const updateAccountMutation = useUpdateAdminAccount(accountId)
  const deactivateAccountMutation = useDeactivateAdminAccount(accountId)
  const reactivateAccountMutation = useReactivateAdminAccount(accountId)
  const deleteAccountMutation = useDeleteAdminAccount(accountId)
  const createSiteMutation = useCreateAdminSite(accountId)
  const [editingSiteId, setEditingSiteId] = useState('')
  const updateSiteMutation = useUpdateAdminSite(editingSiteId || 'pending', accountId)
  const createMemberMutation = useCreateAdminMember(accountId)
  const sendPortalInviteMutation = useSendAdminMemberPortalInvite(accountId)
  const [editingMemberId, setEditingMemberId] = useState('')
  const updateMemberMutation = useUpdateAdminMember(accountId, editingMemberId || 'pending')
  const deleteMemberMutation = useDeleteAdminMember(accountId)
  const transferOwnershipMutation = useTransferAdminOwnership(accountId)

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [accountForm, setAccountForm] = useState({
    name: '',
    billingEmail: '',
    phone: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    subscriptionTier: 'free',
  })
  const [siteModalOpen, setSiteModalOpen] = useState(false)
  const [memberModalOpen, setMemberModalOpen] = useState(false)
  const [transferModalOpen, setTransferModalOpen] = useState(false)
  const [siteForm, setSiteForm] = useState<SiteFormState>(emptySiteForm)
  const [memberForm, setMemberForm] = useState<MemberFormState>(emptyMemberForm)
  const [memberModalError, setMemberModalError] = useState<string | null>(null)
  const [transferUserId, setTransferUserId] = useState('')
  const [accountStatusModalOpen, setAccountStatusModalOpen] = useState(false)
  const [deleteAccountModalOpen, setDeleteAccountModalOpen] = useState(false)
  const [deleteAccountConfirmText, setDeleteAccountConfirmText] = useState('')
  const [overridesExpanded, setOverridesExpanded] = useState(false)
  const [localOverrides, setLocalOverrides] = useState<Record<string, boolean | null>>({})

  const { data: permMatrix } = usePermissionsCatalog({ enabled: canViewPermissionsAdmin })
  const { data: userOverrides } = useUserOverrides(editingMemberId || null, {
    enabled: canViewPermissionsAdmin && !!editingMemberId && memberModalOpen,
  })
  const saveOverridesMutation = useSaveUserOverrides()

  useEffect(() => {
    if (editingMemberId && memberModalOpen) return
    setLocalOverrides((prev) => (Object.keys(prev).length === 0 ? prev : {}))
    setOverridesExpanded(false)
  }, [editingMemberId, memberModalOpen])

  useEffect(() => {
    if (!editingMemberId || !memberModalOpen) return
    const map: Record<string, boolean | null> = {}
    for (const ov of userOverrides || []) {
      map[ov.permissionId] = ov.granted
    }
    setLocalOverrides(map)
  }, [userOverrides, editingMemberId, memberModalOpen])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!memberModalOpen || editingMemberId) return
    const selectedSite = sites.find((site) => site.id === memberForm.siteId) || null
    const nextTimezone = selectedSite?.timezone || account?.primarySite?.timezone || 'UTC'
    setMemberForm((prev) => {
      if (prev.timezone === nextTimezone) return prev
      return { ...prev, timezone: nextTimezone }
    })
  }, [memberModalOpen, editingMemberId, memberForm.siteId, sites, account?.primarySite?.timezone])

  useEffect(() => {
    if (!account) return
    setAccountForm({
      name: account.name || '',
      billingEmail: account.billingEmail || '',
      phone: account.phone || '',
      addressLine1: account.addressLine1 || '',
      addressLine2: account.addressLine2 || '',
      city: account.city || '',
      state: account.state || '',
      postalCode: account.postalCode || '',
      country: account.country || '',
      subscriptionTier: account.subscriptionTier || 'free',
    })
  }, [account])

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isSuperAdmin(currentUser) && !hasPermission(myPermissions, 'accounts.view')) {
      router.replace('/home')
    }
  }, [status, isUserLoading, isPermsLoading, currentUser, myPermissions, router])

  if (status === 'loading' || isUserLoading) {
    return null
  }

  if (status === 'unauthenticated') {
    return null
  }

  if (!isSuperAdmin(currentUser) && !hasPermission(myPermissions, 'accounts.view')) {
    return null
  }

  const owner = members.find((member) => member.role === 'account_owner') || null
  const ownershipCandidates = members.filter((member) => member.role !== 'account_owner')
  const canAssignOwnerOnCreate = !owner

  const openCreateSiteModal = () => {
    setEditingSiteId('')
    setSiteForm({
      ...emptySiteForm,
      timezone: account?.primarySite?.timezone || 'UTC',
    })
    setSiteModalOpen(true)
  }

  const openEditSiteModal = (site: AdminSite) => {
    setEditingSiteId(site.id)
    setSiteForm({
      name: site.name,
      timezone: site.timezone || 'UTC',
      status: site.status || 'active',
      isPrimary: site.isPrimary,
      addressLine1: site.addressLine1 || '',
      addressLine2: site.addressLine2 || '',
      city: site.city || '',
      state: site.state || '',
      postalCode: site.postalCode || '',
      country: site.country || '',
      callerIdName: site.callerIdName || '',
      callerIdNumber: site.callerIdNumber || '',
    })
    setSiteModalOpen(true)
  }

  const openCreateMemberModal = () => {
    const defaultSite = sites.find((site) => site.isPrimary) || sites[0] || null
    setEditingMemberId('')
    setMemberModalError(null)
    setMemberForm({
      ...emptyMemberForm,
      role: 'user',
      siteId: defaultSite?.id || '',
      timezone: defaultSite?.timezone || account?.primarySite?.timezone || 'UTC',
    })
    setMemberModalOpen(true)
  }

  const openEditMemberModal = (member: AdminMember) => {
    setEditingMemberId(member.id)
    setMemberModalError(null)
    setMemberForm({
      firstName: member.firstName || '',
      lastName: member.lastName || '',
      email: getDisplayEmail(member.email),
      role: member.role,
      siteId: member.siteId || '',
      timezone: member.timezone || account?.primarySite?.timezone || 'UTC',
      canUseApp: member.canUseApp,
    })
    setMemberModalOpen(true)
  }

  const handleSaveAccount = async () => {
    try {
      await updateAccountMutation.mutateAsync({
        name: accountForm.name.trim(),
        billingEmail: accountForm.billingEmail.trim() || undefined,
        phone: accountForm.phone.trim() || undefined,
        addressLine1: accountForm.addressLine1.trim() || undefined,
        addressLine2: accountForm.addressLine2.trim() || undefined,
        city: accountForm.city.trim() || undefined,
        state: accountForm.state.trim() || undefined,
        postalCode: accountForm.postalCode.trim() || undefined,
        country: accountForm.country.trim() || undefined,
        subscriptionTier: accountForm.subscriptionTier,
      })
      setNotice({ type: 'success', message: 'Account settings saved.' })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to save account settings.') })
    }
  }

  const handleSaveSite = async () => {
    try {
      const payload = {
        name: siteForm.name.trim(),
        timezone: siteForm.timezone.trim() || 'UTC',
        status: siteForm.status,
        isPrimary: siteForm.isPrimary,
        addressLine1: siteForm.addressLine1.trim() || undefined,
        addressLine2: siteForm.addressLine2.trim() || undefined,
        city: siteForm.city.trim() || undefined,
        state: siteForm.state.trim() || undefined,
        postalCode: siteForm.postalCode.trim() || undefined,
        country: siteForm.country.trim() || undefined,
        callerIdName: siteForm.callerIdName.trim() || undefined,
        callerIdNumber: siteForm.callerIdNumber.trim() || undefined,
      }
      if (editingSiteId) {
        await updateSiteMutation.mutateAsync(payload)
      } else {
        await createSiteMutation.mutateAsync(payload)
      }
      setSiteModalOpen(false)
      setNotice({ type: 'success', message: editingSiteId ? 'Site updated.' : 'Site created.' })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to save site.') })
    }
  }

  const handleSaveMember = async () => {
    setMemberModalError(null)
    try {
      if (editingMemberId) {
        await updateMemberMutation.mutateAsync({
          email: memberForm.email.trim() || undefined,
          firstName: memberForm.firstName.trim() || undefined,
          lastName: memberForm.lastName.trim() || undefined,
          timezone: memberForm.timezone,
          role: memberForm.role,
          siteId: memberForm.siteId || null,
          canUseApp: memberForm.canUseApp,
        })

        if (canEditPermissionsAdmin && (Object.keys(localOverrides).length > 0 || (userOverrides || []).length > 0)) {
          const overridesToSave: Array<{ permissionId: string; granted: boolean | null }> = []

          for (const [permId, granted] of Object.entries(localOverrides)) {
            overridesToSave.push({ permissionId: permId, granted })
          }

          for (const ov of userOverrides || []) {
            if (!(ov.permissionId in localOverrides)) {
              overridesToSave.push({ permissionId: ov.permissionId, granted: null })
            }
          }

          if (overridesToSave.length > 0) {
            await saveOverridesMutation.mutateAsync({
              userId: editingMemberId,
              overrides: overridesToSave,
            })
          }
        }
      } else {
        await createMemberMutation.mutateAsync({
          firstName: memberForm.firstName.trim() || undefined,
          lastName: memberForm.lastName.trim() || undefined,
          email: memberForm.email.trim() || undefined,
          role: memberForm.role,
          siteId: memberForm.siteId || null,
          timezone: memberForm.timezone,
          canUseApp: memberForm.canUseApp,
        })
      }
      setMemberModalOpen(false)
      setNotice({ type: 'success', message: editingMemberId ? 'User updated.' : 'User created.' })
    } catch (error: any) {
      setMemberModalError(apiErrorMessage(error, 'Failed to save user.'))
    }
  }

  const handleDeleteMember = async (member: AdminMember) => {
    if (member.role === 'account_owner') {
      setNotice({ type: 'error', message: 'Transfer ownership before deleting the current owner.' })
      return
    }
    const memberLabel = getDisplayEmail(member.email) || [member.firstName, member.lastName].filter(Boolean).join(' ').trim() || 'this user'
    if (!window.confirm(`Delete ${memberLabel}? This also removes their call records.`)) return
    try {
      await deleteMemberMutation.mutateAsync(member.id)
      setNotice({ type: 'success', message: `${memberLabel} deleted.` })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to delete member.') })
    }
  }

  const handleTransferOwnership = async () => {
    if (!transferUserId) return
    try {
      await transferOwnershipMutation.mutateAsync(transferUserId)
      setTransferModalOpen(false)
      setTransferUserId('')
      setNotice({ type: 'success', message: 'Ownership transferred successfully.' })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to transfer ownership.') })
    }
  }

  const handleImpersonate = (member: AdminMember | { id: string; email: string }) => {
    selectUser(member.id, getDisplayEmail(member.email) || 'Portal access disabled', accountId)
    router.push('/home')
  }

  const handleOpenTenantSettings = (member: AdminMember | { id: string; email: string }) => {
    selectUser(member.id, getDisplayEmail(member.email) || 'Portal access disabled', accountId)
    router.push('/settings/account')
  }

  const handleToggleAccountStatus = async () => {
    if (!account) return
    try {
      if (account.status === 'inactive') {
        await reactivateAccountMutation.mutateAsync()
        setNotice({ type: 'success', message: 'Account reactivated.' })
      } else {
        await deactivateAccountMutation.mutateAsync()
      setNotice({ type: 'success', message: 'Account deactivated. Users will no longer have app access while the account is inactive.' })
      }
      setAccountStatusModalOpen(false)
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to update account status.') })
    }
  }

  const handleDeleteAccount = async () => {
    if (!account) return
    if (deleteAccountConfirmText.trim() !== account.name) {
      setNotice({ type: 'error', message: 'Type the exact account name to confirm permanent deletion.' })
      return
    }

    try {
      const result = await deleteAccountMutation.mutateAsync()
      clearSelection()
      router.push('/admin')
      const authWarningCount = result.authWarnings?.length || 0
      if (authWarningCount > 0) {
        window.alert(`Account deleted, but ${authWarningCount} auth user cleanup warning(s) were reported. Check backend logs for details.`)
      }
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to delete account.') })
    }
  }

  const handleSendPortalInvite = async (member: AdminMember) => {
    try {
      await sendPortalInviteMutation.mutateAsync(member.id)
      setNotice({
        type: 'success',
        message: member.portalInviteState === 'invited_pending'
          ? `Invite resent to ${member.email}.`
          : `Invite sent to ${member.email}.`,
      })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to send portal invite.') })
    }
  }

  function formatPortalAccess(member: AdminMember) {
    if (!member.canUseApp) return 'Disabled'
    if (member.portalInviteState === 'accepted') return 'Active'
    if (member.portalInviteState === 'invited_pending') return 'Invited'
    return 'Ready to invite'
  }

  return (
    <DashboardLayout>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <button type="button" className="back-link" onClick={() => router.push('/admin')}>
              <ArrowLeft size={15} />
              Back to Accounts
            </button>
            <h1 className="page-title">{account?.name || 'Account Detail'}</h1>
            <p className="page-subtitle">Manage account settings, sites, users, and ownership.</p>
          </div>
          <div className="header-actions">
            {owner ? (
              <>
                <button type="button" className="ghost-btn" onClick={() => handleImpersonate(owner)}>
                  <UserRound size={16} />
                  View as Owner
                </button>
                <button type="button" className="ghost-btn" onClick={() => handleOpenTenantSettings(owner)}>
                  <Settings size={16} />
                  Owner Settings
                </button>
              </>
            ) : null}
            {canEdit && (
              <button type="button" className="primary-btn" onClick={openCreateMemberModal}>
                Add User
              </button>
            )}
          </div>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.message}</div>}

        <div className="settings-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Account Summary</h2>
              <p className="section-subtitle">Billing and primary account information.</p>
            </div>
            <button type="button" className="primary-btn" disabled={!canEdit || updateAccountMutation.isPending} onClick={handleSaveAccount}>
              {updateAccountMutation.isPending ? 'Saving...' : 'Save'}
            </button>
          </div>

          <div className="settings-grid">
            <label className="field-group">
              <span className="field-label">Account name</span>
              <input value={accountForm.name} onChange={(event) => setAccountForm((prev) => ({ ...prev, name: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">Billing email</span>
              <input value={accountForm.billingEmail} onChange={(event) => setAccountForm((prev) => ({ ...prev, billingEmail: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">Phone</span>
              <input value={accountForm.phone} onChange={(event) => setAccountForm((prev) => ({ ...prev, phone: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">Subscription tier</span>
              <select value={accountForm.subscriptionTier} onChange={(event) => setAccountForm((prev) => ({ ...prev, subscriptionTier: event.target.value }))}>
                <option value="free">free</option>
                <option value="starter">starter</option>
                <option value="pro">pro</option>
                <option value="enterprise">enterprise</option>
              </select>
            </label>
            <label className="field-group full">
              <span className="field-label">Address line 1</span>
              <input value={accountForm.addressLine1} onChange={(event) => setAccountForm((prev) => ({ ...prev, addressLine1: event.target.value }))} />
            </label>
            <label className="field-group full">
              <span className="field-label">Address line 2</span>
              <input value={accountForm.addressLine2} onChange={(event) => setAccountForm((prev) => ({ ...prev, addressLine2: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">City</span>
              <input value={accountForm.city} onChange={(event) => setAccountForm((prev) => ({ ...prev, city: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">State</span>
              <input value={accountForm.state} onChange={(event) => setAccountForm((prev) => ({ ...prev, state: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">Postal code</span>
              <input value={accountForm.postalCode} onChange={(event) => setAccountForm((prev) => ({ ...prev, postalCode: event.target.value }))} />
            </label>
            <label className="field-group">
              <span className="field-label">Country</span>
              <input value={accountForm.country} onChange={(event) => setAccountForm((prev) => ({ ...prev, country: event.target.value }))} />
            </label>
          </div>

          <div className="pbx-status-row">
            <span className="field-label">Account Status</span>
            <span className={`status-badge ${account?.status === 'inactive' ? 'status-inactive' : 'status-live'}`}>
              {account?.status === 'inactive' ? 'Inactive' : 'Active'}
            </span>
          </div>

          <div className="pbx-status-row">
            <span className="field-label">PBX Status</span>
            <span className={`status-badge ${account?.pbxEnabled ? 'status-live' : 'status-muted'}`}>
              {account?.pbxEnabled ? `Connected to ${account.pbxHost || 'PBX'}` : 'Not configured'}
            </span>
          </div>
        </div>

        <div className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Sites</h2>
              <p className="section-subtitle">Organize extensions and users by office location.</p>
            </div>
            {canEdit && (
              <button type="button" className="primary-btn" onClick={openCreateSiteModal}>
                New
              </button>
            )}
          </div>

          <div className="table-shell">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Timezone</th>
                  <th>Status</th>
                  <th>Users</th>
                  <th className="actions-column">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <td>
                      <div className="stack-cell">
                        <span className="cell-title">{site.name}</span>
                        <span className="cell-subtitle">{site.isPrimary ? 'Primary site' : site.city || site.country || site.slug}</span>
                      </div>
                    </td>
                    <td>{site.timezone}</td>
                    <td>{site.status}</td>
                    <td>{site.memberCount}</td>
                    <td>
                      {canEdit && (
                        <button type="button" className="icon-action" onClick={() => openEditSiteModal(site)}>
                          <PenSquare size={15} />
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!sitesLoading && sites.length === 0 && (
              <div className="empty-state">No sites found for this account.</div>
            )}
          </div>
        </div>

        <div className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Users</h2>
              <p className="section-subtitle">Manage account ownership, user roles, and access flags.</p>
            </div>
            <div className="header-actions">
              {canEdit && (
                <button type="button" className="ghost-btn" disabled={ownershipCandidates.length === 0} onClick={() => setTransferModalOpen(true)}>
                  Transfer Ownership
                </button>
              )}
              {canEdit && (
                <button type="button" className="primary-btn" onClick={openCreateMemberModal}>
                  New
                </button>
              )}
            </div>
          </div>

          <div className="table-shell">
            <table className="data-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Site</th>
                  <th>App</th>
                  <th>Portal</th>
                  <th className="actions-column">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <div className="stack-cell">
                        <span className="cell-title">{[member.firstName, member.lastName].filter(Boolean).join(' ') || getDisplayEmail(member.email) || 'No portal email'}</span>
                        <span className="cell-subtitle">{getDisplayEmail(member.email) || 'App access disabled'}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`role-badge role-${member.role}`}>{formatRole(member.role)}</span>
                    </td>
                    <td>{member.siteName || 'Unassigned'}</td>
                    <td>{member.canUseApp ? 'Enabled' : 'Disabled'}</td>
                    <td>{formatPortalAccess(member)}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="icon-action" onClick={() => handleImpersonate(member)}>
                          <UserRound size={15} />
                          View As
                        </button>
                        {canEdit && (
                          <button type="button" className="icon-action" onClick={() => openEditMemberModal(member)}>
                            <PenSquare size={15} />
                            Edit
                          </button>
                        )}
                        {canEdit && member.canUseApp && member.portalInviteState !== 'accepted' && (
                          <button
                            type="button"
                            className="icon-action"
                            disabled={sendPortalInviteMutation.isPending}
                            onClick={() => handleSendPortalInvite(member)}
                          >
                            {member.portalInviteState === 'invited_pending' ? 'Resend Invite' : 'Invite to Portal'}
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" className="delete-btn" disabled={member.role === 'account_owner'} onClick={() => handleDeleteMember(member)}>
                            <Trash2 size={15} />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!membersLoading && members.length === 0 && (
              <div className="empty-state">No users found for this account.</div>
            )}
          </div>
        </div>

        <div className="section-card danger-card">
          <div className="section-header">
            <div>
              <h2 className="section-title">Account Access & Deletion</h2>
              <p className="section-subtitle">Deactivate this tenant temporarily or permanently delete the account and all tenant data.</p>
            </div>
          </div>

          <div className="danger-grid">
            <div className="danger-item">
              <div className="danger-copy">
                <div className="danger-title">{account?.status === 'inactive' ? 'Reactivate Account' : 'Deactivate Account'}</div>
                <div className="danger-text">
                  {account?.status === 'inactive'
                    ? 'Restore app access for tenant users without changing their saved account data.'
                    : 'Block tenant users from using the app while keeping all account data intact.'}
                </div>
              </div>
              {canEdit && (
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={deactivateAccountMutation.isPending || reactivateAccountMutation.isPending}
                  onClick={() => setAccountStatusModalOpen(true)}
                >
                  {account?.status === 'inactive'
                    ? (reactivateAccountMutation.isPending ? 'Reactivating...' : 'Reactivate Account')
                    : (deactivateAccountMutation.isPending ? 'Deactivating...' : 'Deactivate Account')}
                </button>
              )}
            </div>

            <div className="danger-item danger-item-delete">
              <div className="danger-copy">
                <div className="danger-title">Delete Account Permanently</div>
                <div className="danger-text">
                  Remove the account, its sites, users, extensions, devices, and tenant data. This cannot be undone.
                </div>
              </div>
              {canDelete && (
                <button
                  type="button"
                  className="delete-btn"
                  disabled={deleteAccountMutation.isPending}
                  onClick={() => {
                    setDeleteAccountConfirmText('')
                    setDeleteAccountModalOpen(true)
                  }}
                >
                  {deleteAccountMutation.isPending ? 'Deleting...' : 'Delete Account'}
                </button>
              )}
            </div>
          </div>
        </div>

        {(accountLoading || sitesLoading || membersLoading) && <div className="loading-state">Loading account data...</div>}

        {siteModalOpen && (
          <div className="modal-overlay" onClick={() => setSiteModalOpen(false)}>
            <div className="modal" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">{editingSiteId ? 'Edit Site' : 'New Site'}</div>
              <div className="modal-grid">
                <label className="modal-field">
                  <span>Site name</span>
                  <input value={siteForm.name} onChange={(event) => setSiteForm((prev) => ({ ...prev, name: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Timezone</span>
                  <select value={siteForm.timezone} onChange={(event) => setSiteForm((prev) => ({ ...prev, timezone: event.target.value }))}>
                    {timezones.map((timezone) => (
                      <option key={timezone.value} value={timezone.value}>
                        {timezone.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="modal-field">
                  <span>Status</span>
                  <select value={siteForm.status} onChange={(event) => setSiteForm((prev) => ({ ...prev, status: event.target.value }))}>
                    <option value="active">active</option>
                    <option value="inactive">inactive</option>
                  </select>
                </label>
                <div className="modal-field">
                  <div
                    className="check-row"
                    onClick={() => setSiteForm((prev) => ({ ...prev, isPrimary: !prev.isPrimary }))}
                  >
                    <button type="button" className={`icon-action bulk-check ${siteForm.isPrimary ? 'bulk-check-selected' : ''}`}>
                      {siteForm.isPrimary ? <CheckSquare2 size={15} /> : <Square size={15} />}
                    </button>
                    <span>Primary site</span>
                  </div>
                </div>
                <label className="modal-field full">
                  <span>Address line 1</span>
                  <input value={siteForm.addressLine1} onChange={(event) => setSiteForm((prev) => ({ ...prev, addressLine1: event.target.value }))} />
                </label>
                <label className="modal-field full">
                  <span>Address line 2</span>
                  <input value={siteForm.addressLine2} onChange={(event) => setSiteForm((prev) => ({ ...prev, addressLine2: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>City</span>
                  <input value={siteForm.city} onChange={(event) => setSiteForm((prev) => ({ ...prev, city: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>State</span>
                  <input value={siteForm.state} onChange={(event) => setSiteForm((prev) => ({ ...prev, state: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Postal code</span>
                  <input value={siteForm.postalCode} onChange={(event) => setSiteForm((prev) => ({ ...prev, postalCode: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Country</span>
                  <input value={siteForm.country} onChange={(event) => setSiteForm((prev) => ({ ...prev, country: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Caller ID name</span>
                  <input value={siteForm.callerIdName} onChange={(event) => setSiteForm((prev) => ({ ...prev, callerIdName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Caller ID number</span>
                  <input value={siteForm.callerIdNumber} onChange={(event) => setSiteForm((prev) => ({ ...prev, callerIdNumber: event.target.value }))} />
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setSiteModalOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="primary-btn" disabled={!siteForm.name.trim()} onClick={handleSaveSite}>
                  {editingSiteId ? 'Save Site' : 'Create Site'}
                </button>
              </div>
            </div>
          </div>
        )}

        {memberModalOpen && (
          <div className="modal-overlay" onClick={() => setMemberModalOpen(false)}>
            <div className="modal" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">{editingMemberId ? 'Edit User' : 'Add User'}</div>
              {memberModalError && (
                <div className="notice error" style={{ marginBottom: 16 }}>{memberModalError}</div>
              )}
              <div className="modal-grid">
                <label className="modal-field">
                  <span>First name</span>
                  <input value={memberForm.firstName} onChange={(event) => setMemberForm((prev) => ({ ...prev, firstName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Last name</span>
                  <input value={memberForm.lastName} onChange={(event) => setMemberForm((prev) => ({ ...prev, lastName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Role</span>
                  <select
                    value={memberForm.role}
                    disabled={editingMemberId !== '' && members.find((member) => member.id === editingMemberId)?.role === 'account_owner'}
                    onChange={(event) => setMemberForm((prev) => ({ ...prev, role: event.target.value as MemberFormState['role'] }))}
                  >
                    {(memberForm.role === 'account_owner' || (!editingMemberId && canAssignOwnerOnCreate)) ? <option value="account_owner">Owner</option> : null}
                    <option value="account_admin">Admin</option>
                    <option value="user">User</option>
                  </select>
                </label>
                <label className="modal-field">
                  <span>Email {memberForm.canUseApp ? '*' : '(optional)'}</span>
                  <input
                    value={memberForm.email}
                    onChange={(event) => setMemberForm((prev) => ({ ...prev, email: event.target.value }))}
                    placeholder={memberForm.canUseApp ? 'name@example.com' : 'Only required for portal access'}
                  />
                </label>
                <label className="modal-field">
                  <span>Site</span>
                  <select value={memberForm.siteId} onChange={(event) => setMemberForm((prev) => ({ ...prev, siteId: event.target.value }))}>
                    {sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="modal-field">
                  <span>Timezone</span>
                  <select
                    value={memberForm.timezone}
                    onChange={(event) => setMemberForm((prev) => ({ ...prev, timezone: event.target.value }))}
                  >
                    {timezones.map((timezone) => (
                      <option key={timezone.value} value={timezone.value}>
                        {timezone.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="modal-field">
                  <div
                    className="check-row"
                    onClick={() => setMemberForm((prev) => ({ ...prev, canUseApp: !prev.canUseApp }))}
                  >
                    <button type="button" className={`icon-action bulk-check ${memberForm.canUseApp ? 'bulk-check-selected' : ''}`}>
                      {memberForm.canUseApp ? <CheckSquare2 size={15} /> : <Square size={15} />}
                    </button>
                    <span>App access</span>
                  </div>
                  <div className="field-caption">
                    {memberForm.canUseApp
                      ? (
                        editingMemberId
                          ? 'App access requires a real email. New users without portal access can be invited later once an email is added.'
                          : 'Saving this user will send a portal invite so they can set their own password.'
                      )
                      : 'Email is optional while App access is disabled. You can add, edit, or clear it freely until portal access is enabled.'}
                  </div>
                </div>
              </div>

              {editingMemberId && canViewPermissionsAdmin && permMatrix && (() => {
                const relevantPerms = permMatrix.permissions.filter((p) => p.category === 'client')
                if (relevantPerms.length === 0) return null

                const groupedPerms: Record<string, PermissionEntry[]> = {}
                for (const p of relevantPerms) {
                  const mod = p.key.split('.')[0]
                  if (!groupedPerms[mod]) groupedPerms[mod] = []
                  groupedPerms[mod].push(p)
                }

                function triState(permId: string): 'inherit' | 'allow' | 'deny' {
                  if (!(permId in localOverrides) || localOverrides[permId] === null) return 'inherit'
                  return localOverrides[permId] ? 'allow' : 'deny'
                }

                function cycleTriState(permId: string) {
                  const current = triState(permId)
                  const next = current === 'inherit' ? 'allow' : current === 'allow' ? 'deny' : 'inherit'
                  setLocalOverrides((prev) => {
                    const copy = { ...prev }
                    if (next === 'inherit') {
                      delete copy[permId]
                    } else {
                      copy[permId] = next === 'allow'
                    }
                    return copy
                  })
                }

                return (
                  <div className="overrides-section">
                    <button
                      type="button"
                      className={`overrides-toggle ${!canEditPermissionsAdmin ? 'overrides-toggle-readonly' : ''}`}
                      onClick={() => setOverridesExpanded(!overridesExpanded)}
                    >
                      <ChevronDown size={16} className={`overrides-chevron ${overridesExpanded ? 'overrides-chevron-open' : ''}`} />
                      Permission Overrides
                      <span className="overrides-hint">
                        {Object.keys(localOverrides).length > 0
                          ? `${Object.keys(localOverrides).length} override(s)`
                          : 'Inheriting role defaults'}
                      </span>
                    </button>
                    {overridesExpanded && (
                      <div className="overrides-body">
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
                              {Object.entries(groupedPerms).map(([mod, perms]) =>
                                perms.map((perm, idx) => {
                                  const state = triState(perm.id)
                                  return (
                                    <tr key={perm.id}>
                                      {idx === 0 && (
                                        <td rowSpan={perms.length} className="override-module-cell">
                                          {getPermissionModuleLabel(perm.key)}
                                        </td>
                                      )}
                                      <td>{getPermissionDisplayLabel(perm.key)}</td>
                                      <td className="override-col">
                                        <button
                                          type="button"
                                          className={`override-btn override-${state}`}
                                          disabled={!canEditPermissionsAdmin}
                                          onClick={() => cycleTriState(perm.id)}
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
                      </div>
                    )}
                  </div>
                )
              })()}

              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setMemberModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={
                    editingMemberId
                      ? false
                      : memberForm.canUseApp && !memberForm.email.trim()
                  }
                  onClick={handleSaveMember}
                >
                  {editingMemberId ? 'Save User' : (memberForm.canUseApp ? 'Create & Invite User' : 'Create User')}
                </button>
              </div>
            </div>
          </div>
        )}

        {transferModalOpen && (
          <div className="modal-overlay" onClick={() => setTransferModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">Transfer Ownership</div>
              <label className="modal-field">
                <span>New account owner</span>
                <select value={transferUserId} onChange={(event) => setTransferUserId(event.target.value)}>
                  <option value="">Select a user</option>
                  {ownershipCandidates.map((member) => (
                    <option key={member.id} value={member.id}>
                      {[member.firstName, member.lastName].filter(Boolean).join(' ') || getDisplayEmail(member.email) || 'No portal email'}
                    </option>
                  ))}
                </select>
              </label>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setTransferModalOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="primary-btn" disabled={!transferUserId} onClick={handleTransferOwnership}>
                  Transfer
                </button>
              </div>
            </div>
          </div>
        )}

        {accountStatusModalOpen && account && (
          <div className="modal-overlay" onClick={() => setAccountStatusModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">{account.status === 'inactive' ? 'Reactivate Account' : 'Deactivate Account'}</div>
              <p className="modal-body">
                {account.status === 'inactive'
                  ? `Reactivate ${account.name} and restore app access for users whose personal app access is enabled?`
                  : `Deactivate ${account.name}? Users will be blocked from the app until the account is reactivated.`}
              </p>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setAccountStatusModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={deactivateAccountMutation.isPending || reactivateAccountMutation.isPending}
                  onClick={handleToggleAccountStatus}
                >
                  {account.status === 'inactive'
                    ? (reactivateAccountMutation.isPending ? 'Reactivating...' : 'Reactivate')
                    : (deactivateAccountMutation.isPending ? 'Deactivating...' : 'Deactivate')}
                </button>
              </div>
            </div>
          </div>
        )}

        {deleteAccountModalOpen && account && (
          <div className="modal-overlay" onClick={() => setDeleteAccountModalOpen(false)}>
            <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">Delete Account Permanently</div>
              <p className="modal-body">
                Delete <strong>{account.name}</strong> and all tenant users, sites, extensions, devices, and call data. This cannot be undone.
              </p>
              <label className="modal-field">
                <span>Type account name to confirm</span>
                <input
                  value={deleteAccountConfirmText}
                  onChange={(event) => setDeleteAccountConfirmText(event.target.value)}
                  placeholder={account.name}
                />
              </label>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setDeleteAccountModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="delete-btn"
                  disabled={deleteAccountMutation.isPending || deleteAccountConfirmText.trim() !== account.name}
                  onClick={handleDeleteAccount}
                >
                  {deleteAccountMutation.isPending ? 'Deleting...' : 'Delete Account'}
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
        .field-group.full { grid-column: 1 / -1; }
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
        .field-group input:focus,
        .field-group select:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }

        .pbx-status-row {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-top: 16px;
          padding: 0 6px;
        }

        /* Buttons — match Extensions page */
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
        .check-row {
          display: flex;
          align-items: center;
          gap: 4px;
          cursor: pointer;
          font-size: 13px;
          color: #37352f;
        }
        .check-row .icon-action.bulk-check {
          padding: 4px;
          border: none;
          background: none;
          color: #787774;
        }
        .check-row .icon-action.bulk-check:hover { color: var(--app-accent); }
        .check-row .icon-action.bulk-check.bulk-check-selected { color: var(--app-accent); }
        .check-row span {
          font-size: 13px;
          font-weight: 400;
          text-transform: none;
          letter-spacing: 0;
          margin-bottom: 0;
        }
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

        /* Table — match Extensions page */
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
        .status-muted {
          background: rgba(55,53,47,0.09);
          color: #37352f;
        }
        .danger-card {
          border-color: #f0b8b4;
        }
        .danger-grid {
          display: grid;
          gap: 14px;
          margin-top: 8px;
        }
        .danger-item {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
          padding: 16px 0;
          border-top: 1px solid #f1f1ef;
        }
        .danger-item:first-child {
          border-top: none;
          padding-top: 0;
        }
        .danger-copy {
          display: grid;
          gap: 4px;
        }
        .danger-title {
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
        }
        .danger-text {
          font-size: 13px;
          color: #787774;
          line-height: 1.5;
          max-width: 560px;
        }
        .danger-item-delete .danger-title {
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
        .actions-column { width: 250px; text-align: center; }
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
        .empty-state, .loading-state {
          padding: 28px 18px;
          color: #787774;
          font-size: 13px;
          text-align: center;
        }

        /* Modal — match Extensions edit modal */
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
        .modal.modal-narrow { width: 400px; }
        .modal-title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px;
        }
        .modal-body {
          margin: 0 0 16px;
          color: #37352f;
          font-size: 14px;
          line-height: 1.6;
          padding: 0 6px;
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
        .modal-field input:focus,
        .modal-field select:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }
        .modal-field input:disabled,
        .modal-field select:disabled {
          background: #fafaf9;
          color: #787774;
          cursor: not-allowed;
        }
        .field-caption {
          margin-top: 8px;
          font-size: 12px;
          line-height: 1.5;
          color: #787774;
        }

        /* Permission Overrides section in member modal */
        .overrides-section {
          margin-top: 8px;
          border-top: 1px solid #e9e9e7;
          padding-top: 12px;
        }
        .overrides-toggle {
          display: flex;
          align-items: center;
          gap: 6px;
          background: none;
          border: none;
          padding: 6px 6px;
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
          cursor: pointer;
          font-family: inherit;
          width: 100%;
          text-align: left;
        }
        .overrides-toggle:hover { color: var(--app-accent); }
        .overrides-chevron {
          transition: transform 0.15s ease;
          flex-shrink: 0;
        }
        .overrides-chevron-open {
          transform: rotate(180deg);
        }
        .overrides-hint {
          font-weight: 400;
          font-size: 12px;
          color: #787774;
          margin-left: auto;
        }
        .overrides-body {
          margin-top: 8px;
        }
        .overrides-table-shell {
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          overflow: auto;
          max-height: 320px;
        }
        .overrides-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 12px;
          font-family: inherit;
        }
        .overrides-table th {
          text-align: left;
          padding: 8px 12px;
          font-weight: 600;
          color: #787774;
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          border-bottom: 1px solid #e9e9e7;
          background: #fafaf9;
          white-space: nowrap;
          position: sticky;
          top: 0;
          z-index: 1;
        }
        .overrides-table td {
          padding: 6px 12px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          vertical-align: middle;
        }
        .overrides-table tbody tr:last-child td { border-bottom: none; }
        .override-module-cell {
          font-weight: 600;
          color: #37352f;
          border-right: 1px solid #f1f1ef;
        }
        .override-col {
          width: 90px;
          text-align: center;
        }
        .override-btn {
          padding: 3px 10px;
          border-radius: 4px;
          font-size: 11px;
          font-weight: 500;
          cursor: pointer;
          font-family: inherit;
          border: 1px solid transparent;
          min-width: 60px;
        }
        .override-inherit {
          background: rgba(55,53,47,0.06);
          color: #787774;
          border-color: #d7d5d1;
        }
        .override-inherit:hover { background: rgba(55,53,47,0.12); }
        .override-allow {
          background: #dbf5e0;
          color: #1a7f37;
          border-color: #a3d9b1;
        }
        .override-allow:hover { background: #c6edcf; }
        .override-deny {
          background: #fce8e6;
          color: #c0362c;
          border-color: #f0b8b4;
        }
        .override-deny:hover { background: #f8d5d2; }

        @media (max-width: 1024px) {
          .page-shell { padding: 16px; }
          .settings-grid, .modal-grid { grid-template-columns: 1fr; }
          .field-group.full, .modal-field.full { grid-column: auto; }
          .row-actions, .header-actions { flex-wrap: wrap; }
        }
      `}</style>
    </DashboardLayout>
  )
}
