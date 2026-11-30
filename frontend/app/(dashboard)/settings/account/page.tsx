'use client'

import { useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { CheckSquare2, PenSquare, Square, Trash2 } from 'lucide-react'
import DashboardLayout from '@/components/DashboardLayout'
import { useSelectedUser } from '@/hooks/use-selected-user'
import {
  useAccountMembers,
  useAccountProfile,
  useAccountSites,
  useCreateAccountMember,
  useCreateAccountSite,
  useDeleteAccountMember,
  useDeleteAccountSite,
  useSendAccountMemberPortalInvite,
  useTransferAccountOwnership,
  useUpdateAccountMember,
  useUpdateAccountProfile,
  useUpdateAccountSite,
} from '@/hooks/use-account-management'
import type { AdminMember } from '@/hooks/use-admin-members'
import type { AdminSite } from '@/hooks/use-admin-sites'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { getCommonTimezones } from '@/lib/timezone'

const ROLE_LABELS: Record<string, string> = {
  account_owner: 'Owner',
  account_admin: 'Admin',
  user: 'User',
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

function formatDateTime(value: string | null | undefined) {
  if (!value) return 'N/A'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'N/A'
  return date.toLocaleString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatDateShort(value: string | null | undefined) {
  if (!value) return 'N/A'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'N/A'
  return date.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export default function AccountSettingsPage() {
  const { data: session, status } = useSession()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const { data: user, isLoading: isUserLoading, error } = useSelectedUser()
  const queryClient = useQueryClient()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!user })
  const timezones = getCommonTimezones()

  const canViewPage = hasPermission(myPermissions, 'account_settings.view')
  const canViewProfile = hasPermission(myPermissions, 'account_settings.profile.view')
  const canEditProfile = hasPermission(myPermissions, 'account_settings.profile.edit')
  const canViewAccount = hasPermission(myPermissions, 'account_settings.account.view')
  const canEditAccount = hasPermission(myPermissions, 'account_settings.account.edit')
  const canViewSites = hasPermission(myPermissions, 'account_settings.sites.view')
  const canEditSites = hasPermission(myPermissions, 'account_settings.sites.edit')
  const canDeleteSites = hasPermission(myPermissions, 'account_settings.sites.delete')
  const canViewUsers = hasPermission(myPermissions, 'account_settings.users.view')
  const canEditUsers = hasPermission(myPermissions, 'account_settings.users.edit')
  const canDeleteUsers = hasPermission(myPermissions, 'account_settings.users.delete')

  const {
    data: account,
    isLoading: isAccountLoading,
  } = useAccountProfile(selectedAccountId, { enabled: canViewPage && canViewAccount })
  const {
    data: sites = [],
    isLoading: isSitesLoading,
  } = useAccountSites(selectedAccountId, { enabled: canViewPage && canViewSites })
  const {
    data: members = [],
    isLoading: isMembersLoading,
  } = useAccountMembers(selectedAccountId, { enabled: canViewPage && canViewUsers })

  const updateAccountMutation = useUpdateAccountProfile(selectedAccountId)
  const createSiteMutation = useCreateAccountSite(selectedAccountId)
  const [editingSiteId, setEditingSiteId] = useState('')
  const updateSiteMutation = useUpdateAccountSite(editingSiteId || 'pending', selectedAccountId)
  const deleteSiteMutation = useDeleteAccountSite(selectedAccountId)
  const createMemberMutation = useCreateAccountMember(selectedAccountId)
  const [editingMemberId, setEditingMemberId] = useState('')
  const updateMemberMutation = useUpdateAccountMember(editingMemberId || 'pending', selectedAccountId)
  const deleteMemberMutation = useDeleteAccountMember(selectedAccountId)
  const sendPortalInviteMutation = useSendAccountMemberPortalInvite(selectedAccountId)
  const transferOwnershipMutation = useTransferAccountOwnership(selectedAccountId)

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [accountError, setAccountError] = useState<string | null>(null)
  const [memberModalError, setMemberModalError] = useState<string | null>(null)
  const [isSavingProfile, setIsSavingProfile] = useState(false)
  const [siteModalOpen, setSiteModalOpen] = useState(false)
  const [memberModalOpen, setMemberModalOpen] = useState(false)
  const [transferModalOpen, setTransferModalOpen] = useState(false)
  const [transferUserId, setTransferUserId] = useState('')
  const [siteForm, setSiteForm] = useState<SiteFormState>(emptySiteForm)
  const [memberForm, setMemberForm] = useState<MemberFormState>(emptyMemberForm)

  const initialProfile = useMemo(
    () => ({
      firstName: user?.firstName || '',
      lastName: user?.lastName || '',
      companyName: user?.companyName || '',
      phone: user?.phone || '',
      addressLine1: user?.addressLine1 || '',
      addressLine2: user?.addressLine2 || '',
      city: user?.city || '',
      state: user?.state || '',
      postalCode: user?.postalCode || '',
      country: user?.country || '',
    }),
    [user]
  )
  const [profileForm, setProfileForm] = useState(initialProfile)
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

  useEffect(() => {
    setProfileForm(initialProfile)
  }, [initialProfile])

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

  if (status === 'loading' || isUserLoading || isPermsLoading) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  if (status === 'unauthenticated') {
    redirect('/login')
  }

  if (error) {
    return (
      <DashboardLayout>
        <div className="page-shell">
          <div className="page-header">
            <h1 className="page-title">Account Settings</h1>
            <p className="page-subtitle">Error loading account settings. Please refresh and try again.</p>
          </div>
        </div>
      </DashboardLayout>
    )
  }

  if (!canViewPage) {
    return null
  }

  const owner = members.find((member) => member.role === 'account_owner') || null
  const ownershipCandidates = members.filter((member) => member.role !== 'account_owner')
  const canAssignOwnerOnCreate = !owner
  const isLoadingPage =
    isAccountLoading
    || (canViewSites && isSitesLoading)
    || (canViewUsers && isMembersLoading)

  function formatPortalAccess(member: AdminMember) {
    if (!member.canUseApp) return 'Disabled'
    if (member.portalInviteState === 'accepted') return 'Active'
    if (member.portalInviteState === 'invited_pending') return 'Invited'
    return 'Ready to invite'
  }

  const handleProfileChange = (key: keyof typeof profileForm, value: string) => {
    setProfileForm((prev) => ({ ...prev, [key]: value }))
  }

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

  const handleSaveProfile = async () => {
    setIsSavingProfile(true)
    setProfileError(null)

    const requiredFields: Array<[string, string]> = [
      ['First name', profileForm.firstName],
      ['Last name', profileForm.lastName],
      ['Company name', profileForm.companyName],
      ['Phone', profileForm.phone],
      ['Address line 1', profileForm.addressLine1],
      ['City', profileForm.city],
      ['State', profileForm.state],
      ['ZIP / Postal', profileForm.postalCode],
      ['Country', profileForm.country],
    ]
    for (const [label, value] of requiredFields) {
      if (!value || value.trim().length === 0) {
        setProfileError(`${label} is required`)
        setIsSavingProfile(false)
        return
      }
    }

    try {
      const url = buildApiUrl('/api/v1/user/profile', { userId: selectedUserId, accountId: selectedAccountId })
      await apiClient.patch(url, {
        firstName: profileForm.firstName,
        lastName: profileForm.lastName,
        companyName: profileForm.companyName,
        phone: profileForm.phone,
        addressLine1: profileForm.addressLine1,
        addressLine2: profileForm.addressLine2,
        city: profileForm.city,
        state: profileForm.state,
        postalCode: profileForm.postalCode,
        country: profileForm.country,
      })

      await queryClient.invalidateQueries({ queryKey: ['user'] })
      await queryClient.invalidateQueries({ queryKey: ['user', selectedAccountId || selectedUserId || 'current'] })
      setNotice({ type: 'success', message: 'Profile updated successfully.' })
    } catch (err: any) {
      setProfileError(err?.response?.data?.message || 'Failed to save profile')
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleSaveAccount = async () => {
    setAccountError(null)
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
      setNotice({ type: 'success', message: 'Account settings updated.' })
    } catch (error: any) {
      setAccountError(apiErrorMessage(error, 'Failed to save account settings.'))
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

  const handleDeleteSite = async (site: AdminSite) => {
    if (!window.confirm(`Delete ${site.name}? This will unassign the site from related records.`)) return
    try {
      await deleteSiteMutation.mutateAsync(site.id)
      setNotice({ type: 'success', message: `${site.name} deleted.` })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to delete site.') })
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
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to delete user.') })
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

  return (
    <DashboardLayout>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <h1 className="page-title">Account Settings</h1>
            <p className="page-subtitle">Manage your profile, account details, sites, and user access.</p>
          </div>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.message}</div>}

        {canViewProfile && (
          <div className="settings-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">Profile</h2>
                <p className="section-subtitle">Personal contact and account profile information.</p>
              </div>
              {canEditProfile && (
                <button type="button" className="primary-btn" disabled={isSavingProfile} onClick={handleSaveProfile}>
                  {isSavingProfile ? 'Saving...' : 'Save'}
                </button>
              )}
            </div>

            {profileError && <div className="notice error">{profileError}</div>}

            <div className="settings-grid">
              <label className="field-group">
                <span className="field-label">First name</span>
                <input
                  value={profileForm.firstName}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('firstName', event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Last name</span>
                <input
                  value={profileForm.lastName}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('lastName', event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Email</span>
                <input value={user?.email || session?.user?.email || ''} disabled />
              </label>
              <label className="field-group">
                <span className="field-label">Company name</span>
                <input
                  value={profileForm.companyName}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('companyName', event.target.value)}
                />
              </label>
              <label className="field-group full">
                <span className="field-label">Phone</span>
                <input
                  value={profileForm.phone}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('phone', event.target.value)}
                />
              </label>
              <label className="field-group full">
                <span className="field-label">Address line 1</span>
                <input
                  value={profileForm.addressLine1}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('addressLine1', event.target.value)}
                />
              </label>
              <label className="field-group full">
                <span className="field-label">Address line 2</span>
                <input
                  value={profileForm.addressLine2}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('addressLine2', event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">City</span>
                <input
                  value={profileForm.city}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('city', event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">State</span>
                <input
                  value={profileForm.state}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('state', event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Postal code</span>
                <input
                  value={profileForm.postalCode}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('postalCode', event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Country</span>
                <input
                  value={profileForm.country}
                  disabled={!canEditProfile}
                  onChange={(event) => handleProfileChange('country', event.target.value)}
                />
              </label>
            </div>

            <div className="meta-grid">
              <div className="meta-item">
                <span className="field-label">Terms Accepted</span>
                <span className="meta-value">{formatDateShort(user?.tosAcceptedAt)}</span>
              </div>
              <div className="meta-item">
                <span className="field-label">Privacy Accepted</span>
                <span className="meta-value">{formatDateShort(user?.privacyAcceptedAt)}</span>
              </div>
            </div>
          </div>
        )}

        {canViewAccount && (
          <div className="settings-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">Account</h2>
                <p className="section-subtitle">Business profile, billing details, and account status.</p>
              </div>
              {canEditAccount && (
                <button
                  type="button"
                  className="primary-btn"
                  disabled={updateAccountMutation.isPending}
                  onClick={handleSaveAccount}
                >
                  {updateAccountMutation.isPending ? 'Saving...' : 'Save'}
                </button>
              )}
            </div>

            {accountError && <div className="notice error">{accountError}</div>}

            <div className="settings-grid">
              <label className="field-group">
                <span className="field-label">Account name</span>
                <input
                  value={accountForm.name}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, name: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Billing email</span>
                <input
                  value={accountForm.billingEmail}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, billingEmail: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Phone</span>
                <input
                  value={accountForm.phone}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, phone: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Subscription tier</span>
                <select
                  value={accountForm.subscriptionTier}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, subscriptionTier: event.target.value }))}
                >
                  <option value="free">free</option>
                  <option value="starter">starter</option>
                  <option value="pro">pro</option>
                  <option value="enterprise">enterprise</option>
                </select>
              </label>
              <label className="field-group full">
                <span className="field-label">Address line 1</span>
                <input
                  value={accountForm.addressLine1}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, addressLine1: event.target.value }))}
                />
              </label>
              <label className="field-group full">
                <span className="field-label">Address line 2</span>
                <input
                  value={accountForm.addressLine2}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, addressLine2: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">City</span>
                <input
                  value={accountForm.city}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, city: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">State</span>
                <input
                  value={accountForm.state}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, state: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Postal code</span>
                <input
                  value={accountForm.postalCode}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, postalCode: event.target.value }))}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Country</span>
                <input
                  value={accountForm.country}
                  disabled={!canEditAccount}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, country: event.target.value }))}
                />
              </label>
            </div>

            <div className="status-row">
              <span className="field-label">Account Status</span>
              <span className={`status-badge ${account?.status === 'inactive' ? 'status-inactive' : 'status-live'}`}>
                {account?.status === 'inactive' ? 'Inactive' : 'Active'}
              </span>
            </div>

            <div className="status-row">
              <span className="field-label">PBX Status</span>
              <span className={`status-badge ${account?.pbxEnabled ? 'status-live' : 'status-muted'}`}>
                {account?.pbxEnabled ? `Connected to ${account.pbxHost || 'PBX'}` : 'Not configured'}
              </span>
            </div>

            <div className="meta-grid meta-grid-single">
              <div className="meta-item">
                <span className="field-label">Account Created</span>
                <span className="meta-value">{formatDateTime(account?.createdAt)}</span>
              </div>
            </div>
          </div>
        )}

        {canViewSites && (
          <div className="section-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">Sites</h2>
                <p className="section-subtitle">Organize extensions and users by office location.</p>
              </div>
              {canEditSites && (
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
                        <div className="row-actions">
                          {canEditSites && (
                            <button type="button" className="icon-action" onClick={() => openEditSiteModal(site)}>
                              <PenSquare size={15} />
                              Edit
                            </button>
                          )}
                          {canDeleteSites && (
                            <button type="button" className="delete-btn" onClick={() => handleDeleteSite(site)}>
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

              {!isSitesLoading && sites.length === 0 && (
                <div className="empty-state">No sites found for this account.</div>
              )}
            </div>
          </div>
        )}

        {canViewUsers && (
          <div className="section-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">Users</h2>
                <p className="section-subtitle">Manage account ownership, user roles, and access flags.</p>
              </div>
              <div className="header-actions">
                {canEditUsers && (
                  <button type="button" className="ghost-btn" disabled={ownershipCandidates.length === 0} onClick={() => setTransferModalOpen(true)}>
                    Transfer Ownership
                  </button>
                )}
                {canEditUsers && (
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
                          {canEditUsers && (
                            <button type="button" className="icon-action" onClick={() => openEditMemberModal(member)}>
                              <PenSquare size={15} />
                              Edit
                            </button>
                          )}
                          {canEditUsers && member.canUseApp && member.portalInviteState !== 'accepted' && (
                            <button
                              type="button"
                              className="icon-action"
                              disabled={sendPortalInviteMutation.isPending}
                              onClick={() => handleSendPortalInvite(member)}
                            >
                              {member.portalInviteState === 'invited_pending' ? 'Resend Invite' : 'Invite to Portal'}
                            </button>
                          )}
                          {canDeleteUsers && (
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

              {!isMembersLoading && members.length === 0 && (
                <div className="empty-state">No users found for this account.</div>
              )}
            </div>
          </div>
        )}

        {isLoadingPage && <div className="loading-state">Loading account data...</div>}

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
                  <div className="check-row" onClick={() => setSiteForm((prev) => ({ ...prev, isPrimary: !prev.isPrimary }))}>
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
              {memberModalError && <div className="notice error" style={{ marginBottom: 16 }}>{memberModalError}</div>}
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
                  <div className="check-row" onClick={() => setMemberForm((prev) => ({ ...prev, canUseApp: !prev.canUseApp }))}>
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
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setMemberModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={editingMemberId ? false : memberForm.canUseApp && !memberForm.email.trim()}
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
        .field-group.full {
          grid-column: 1 / -1;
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
        .field-group input:focus,
        .field-group select:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }
        .field-group input:disabled,
        .field-group select:disabled {
          background: #fafaf9;
          color: #787774;
          cursor: not-allowed;
        }
        .meta-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 14px;
          margin-top: 18px;
          padding-top: 18px;
          border-top: 1px solid #f1f1ef;
        }
        .meta-grid-single {
          grid-template-columns: 1fr;
        }
        .meta-item {
          display: grid;
          gap: 6px;
        }
        .meta-value {
          font-size: 13px;
          color: #37352f;
        }
        .status-row {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-top: 16px;
          padding: 0 6px;
        }
        .header-actions, .row-actions, .modal-actions {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .row-actions {
          flex-wrap: wrap;
        }
        .modal-actions {
          justify-content: flex-end;
          margin-top: 24px;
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
        .primary-btn:hover:not(:disabled) {
          background: var(--app-accent-hover);
        }
        .primary-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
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
        .ghost-btn:hover:not(:disabled), .icon-action:hover:not(:disabled) {
          background: #f7f6f3;
        }
        .ghost-btn:disabled, .icon-action:disabled {
          opacity: 0.6;
          cursor: not-allowed;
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
        .delete-btn:hover:not(:disabled) {
          background: #fce8e6;
        }
        .delete-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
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
        .data-table tbody tr:last-child td {
          border-bottom: none;
        }
        .data-table tbody tr:hover {
          background: #fafaf9;
        }
        .stack-cell {
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        .cell-title {
          font-weight: 600;
          color: #37352f;
        }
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
        .actions-column {
          width: 250px;
          text-align: center;
        }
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
        .check-row .icon-action.bulk-check:hover {
          color: var(--app-accent);
        }
        .check-row .icon-action.bulk-check.bulk-check-selected {
          color: var(--app-accent);
        }
        .check-row span {
          font-size: 13px;
          font-weight: 400;
          text-transform: none;
          letter-spacing: 0;
          margin-bottom: 0;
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
        .modal.modal-narrow {
          width: 400px;
        }
        .modal-title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px;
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
        .modal-field.full {
          grid-column: 1 / -1;
        }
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
        @media (max-width: 1024px) {
          .page-shell {
            padding: 16px;
          }
          .settings-grid, .modal-grid, .meta-grid {
            grid-template-columns: 1fr;
          }
          .field-group.full, .modal-field.full {
            grid-column: auto;
          }
          .header-actions, .row-actions {
            flex-wrap: wrap;
          }
        }
      `}</style>
    </DashboardLayout>
  )
}

