'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Toggle from '@/components/ui/Toggle'
import { useAdminAccounts, useCreateAdminAccount } from '@/hooks/use-admin-accounts'
import { useSignupSettings, useUpdateSignupSettings } from '@/hooks/use-signup-settings'
import { useAsteriskAvailableServers } from '@/hooks/use-asterisk-tenant'
import { useUser } from '@/hooks/use-user'
import { isAdmin, isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { getCommonTimezones } from '@/lib/timezone'
import { Building2, Plus, Search } from 'lucide-react'
import { apiErrorMessage } from '@/lib/api-errors'

export default function AdminAccountsOverviewPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'accounts.edit')
  const router = useRouter()

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [form, setForm] = useState({
    accountName: '',
    billingEmail: '',
    phone: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    subscriptionTier: 'free',
    serverId: '',
    siteName: '',
    timezone: 'UTC',
    ownerFirstName: '',
    ownerLastName: '',
    ownerEmail: '',
    ownerPortalAccess: false,
  })

  const { data: accounts = [], isLoading } = useAdminAccounts(searchQuery, { enabled: isAdmin(currentUser) })
  const createAccountMutation = useCreateAdminAccount()
  const { data: signupSettings } = useSignupSettings({ enabled: isSuperAdmin(currentUser) })
  const updateSignupSettings = useUpdateSignupSettings()
  // Fetch available Asterisk servers while the admin is creating an account.
  const { data: availableServers = [] } = useAsteriskAvailableServers({
    enabled: modalOpen,
  })
  const timezones = getCommonTimezones()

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

  const activeCount = accounts.filter((account) => account.status !== 'inactive').length
  const inactiveCount = accounts.filter((account) => account.status === 'inactive').length
  const rows = accounts.filter((account) => {
    if (statusFilter === 'active') return account.status !== 'inactive'
    if (statusFilter === 'inactive') return account.status === 'inactive'
    return true
  })

  const resetForm = () => {
    setForm({
      accountName: '',
      billingEmail: '',
      phone: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      country: '',
      subscriptionTier: 'free',
      serverId: '',
      siteName: '',
      timezone: 'UTC',
      ownerFirstName: '',
      ownerLastName: '',
      ownerEmail: '',
      ownerPortalAccess: false,
    })
  }

  const canSubmitAccount = Boolean(
    form.accountName.trim()
    && form.ownerFirstName.trim()
    && form.ownerLastName.trim()
    && (!form.ownerPortalAccess || form.ownerEmail.trim())
  )

  const handleCreateAccount = async () => {
    try {
      const created = await createAccountMutation.mutateAsync({
        account: {
          name: form.accountName.trim(),
          billingEmail: form.billingEmail.trim() || undefined,
          phone: form.phone.trim() || undefined,
          addressLine1: form.addressLine1.trim() || undefined,
          addressLine2: form.addressLine2.trim() || undefined,
          city: form.city.trim() || undefined,
          state: form.state.trim() || undefined,
          postalCode: form.postalCode.trim() || undefined,
          country: form.country.trim() || undefined,
          subscriptionTier: form.subscriptionTier,
        },
        site: {
          name: form.siteName.trim() || `${form.accountName.trim()} Main Site`,
          timezone: form.timezone.trim() || 'UTC',
          addressLine1: form.addressLine1.trim() || undefined,
          addressLine2: form.addressLine2.trim() || undefined,
          city: form.city.trim() || undefined,
          state: form.state.trim() || undefined,
          postalCode: form.postalCode.trim() || undefined,
          country: form.country.trim() || undefined,
        },
        owner: {
          firstName: form.ownerFirstName.trim(),
          lastName: form.ownerLastName.trim(),
          email: form.ownerEmail.trim() || undefined,
          canUseApp: form.ownerPortalAccess,
        },
        serverId: form.serverId || null,
      })
      // A provisioning warning (e.g. Asterisk tenant failed) is non-fatal: the account exists.
      setNotice(
        created.warning
          ? { type: 'error', message: created.warning }
          : { type: 'success', message: `Created ${created.name}.` }
      )
      setModalOpen(false)
      resetForm()
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to create account.') })
    }
  }

  const handleToggleSignups = async (signupsEnabled: boolean) => {
    try {
      await updateSignupSettings.mutateAsync(signupsEnabled)
      setNotice({ type: 'success', message: signupsEnabled ? 'New sign-ups are open.' : 'New sign-ups are closed.' })
    } catch (error) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to update sign-up setting.') })
    }
  }

  return (
    <>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <h1 className="page-title">Accounts</h1>
            <p className="page-subtitle">Manage tenants, sites, ownership, and member access.</p>
          </div>
          <div className="header-actions">
            {isSuperAdmin(currentUser) && signupSettings && (
              <Toggle
                checked={signupSettings.signupsEnabled}
                disabled={updateSignupSettings.isPending}
                onChange={handleToggleSignups}
                label="Allow new sign-ups"
                title="Controls the public sign-up page. Accounts you create here are not affected."
              />
            )}
            {canEdit && (
              <button type="button" className="primary-btn" onClick={() => setModalOpen(true)}>
                <Plus size={16} />
                New Account
              </button>
            )}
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
              placeholder="Search by account, owner, or email"
            />
          </div>
          <div className="filter-group" aria-label="Filter accounts by status">
            <button
              type="button"
              className={`filter-chip ${statusFilter === 'all' ? 'filter-chip-active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              All
              <span className="filter-count">{accounts.length}</span>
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
                <th>Account</th>
                <th>Primary Site</th>
                <th>Owner</th>
                <th>Members</th>
                <th>Sites</th>
                <th>Interactions</th>
                <th>Status</th>
                <th>Tenant</th>
                <th>Plan</th>
                <th className="actions-column">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((account) => (
                <tr key={account.id}>
                  <td>
                    <div className="identity-cell">
                      <div className="avatar">
                        <Building2 size={16} />
                      </div>
                      <div>
                        <a
                          href={`/console/accounts/${account.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="account-link"
                        >
                          {account.name}
                        </a>
                        <div className="identity-subtitle">{account.billingEmail || account.phone || account.slug}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="stack-cell">
                      <span>{account.primarySite?.name || 'No site'}</span>
                      <span className="muted">{account.primarySite?.timezone || 'UTC'}</span>
                    </div>
                  </td>
                  <td>
                    {account.owner ? (
                      <div className="stack-cell">
                        <span>{[account.owner.firstName, account.owner.lastName].filter(Boolean).join(' ') || account.owner.email}</span>
                        <span className="muted">{account.owner.email}</span>
                      </div>
                    ) : (
                      <span className="muted">No owner</span>
                    )}
                  </td>
                  <td>{account.memberCount}</td>
                  <td>{account.siteCount}</td>
                  <td>{account.callCount}</td>
                  <td>
                    <span className={`status-badge ${account.status === 'inactive' ? 'status-inactive' : 'status-active'}`}>
                      {account.status === 'inactive' ? 'Inactive' : 'Active'}
                    </span>
                  </td>
                  <td>
                    {account.tenant ? (
                      <div className="stack-cell">
                        <span>{account.tenant.tenantCode}</span>
                        <span className="muted">{account.tenant.serverName || 'Unknown server'}</span>
                      </div>
                    ) : (
                      <span className="muted">No tenant</span>
                    )}
                  </td>
                  <td>{account.subscriptionTier}</td>
                  <td>
                    <div className="row-actions">
                      <a
                        href={`/console/accounts/${account.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="icon-action"
                      >
                        Manage
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {!isLoading && rows.length === 0 && (
            <div className="empty-state">
              <div className="empty-title">No accounts found</div>
              <div className="empty-subtitle">
                {searchQuery.trim() || statusFilter !== 'all'
                  ? 'Try a different search or status filter.'
                  : 'Create the first tenant account from this page.'}
              </div>
            </div>
          )}
        </div>

        {modalOpen && (
          <div className="modal-overlay" onClick={() => setModalOpen(false)}>
            <div className="modal" onClick={(event) => event.stopPropagation()}>
              <div className="modal-title">New Account</div>
              <div className="modal-grid">
                <label className="modal-field">
                  <span>Account name</span>
                  <input value={form.accountName} onChange={(event) => setForm((prev) => ({ ...prev, accountName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Billing email</span>
                  <input value={form.billingEmail} onChange={(event) => setForm((prev) => ({ ...prev, billingEmail: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Phone</span>
                  <input value={form.phone} onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Subscription</span>
                  <select value={form.subscriptionTier} onChange={(event) => setForm((prev) => ({ ...prev, subscriptionTier: event.target.value }))}>
                    <option value="free">free</option>
                    <option value="starter">starter</option>
                    <option value="pro">pro</option>
                    <option value="enterprise">enterprise</option>
                  </select>
                </label>
                <label className="modal-field">
                  <span>Asterisk server</span>
                  <select value={form.serverId} onChange={(event) => setForm((prev) => ({ ...prev, serverId: event.target.value }))}>
                    <option value="">Auto-pick (server with capacity)</option>
                    {availableServers.map((server) => (
                      <option key={server.id} value={server.id} disabled={!server.hasCapacity}>
                        {server.name}{server.hasCapacity ? '' : ' (no capacity)'}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="modal-field full">
                  <span>Address line 1</span>
                  <input value={form.addressLine1} onChange={(event) => setForm((prev) => ({ ...prev, addressLine1: event.target.value }))} />
                </label>
                <label className="modal-field full">
                  <span>Address line 2</span>
                  <input value={form.addressLine2} onChange={(event) => setForm((prev) => ({ ...prev, addressLine2: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>City</span>
                  <input value={form.city} onChange={(event) => setForm((prev) => ({ ...prev, city: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>State</span>
                  <input value={form.state} onChange={(event) => setForm((prev) => ({ ...prev, state: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Postal code</span>
                  <input value={form.postalCode} onChange={(event) => setForm((prev) => ({ ...prev, postalCode: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Country</span>
                  <input value={form.country} onChange={(event) => setForm((prev) => ({ ...prev, country: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Primary site</span>
                  <input value={form.siteName} onChange={(event) => setForm((prev) => ({ ...prev, siteName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Timezone</span>
                  <select value={form.timezone} onChange={(event) => setForm((prev) => ({ ...prev, timezone: event.target.value }))}>
                    {timezones.map((timezone) => (
                      <option key={timezone.value} value={timezone.value}>
                        {timezone.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="modal-section">Owner</div>
                <label className="modal-field">
                  <span>First name</span>
                  <input value={form.ownerFirstName} onChange={(event) => setForm((prev) => ({ ...prev, ownerFirstName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Last name</span>
                  <input value={form.ownerLastName} onChange={(event) => setForm((prev) => ({ ...prev, ownerLastName: event.target.value }))} />
                </label>
                <label className="modal-field">
                  <span>Email{form.ownerPortalAccess ? '' : ' (optional)'}</span>
                  <input type="email" value={form.ownerEmail} onChange={(event) => setForm((prev) => ({ ...prev, ownerEmail: event.target.value }))} />
                </label>
                <div className="modal-field owner-access">
                  <Toggle
                    checked={form.ownerPortalAccess}
                    onChange={(checked) => setForm((prev) => ({ ...prev, ownerPortalAccess: checked }))}
                    label="Portal access"
                    title="Email the owner an invite to set their password"
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={createAccountMutation.isPending || !canSubmitAccount}
                  onClick={handleCreateAccount}
                >
                  {createAccountMutation.isPending ? 'Creating...' : 'Create Account'}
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
        .row-actions,
        .modal-actions {
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .modal-actions {
          justify-content: flex-end;
          margin-top: 24px;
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
        }
        .data-table tbody tr:last-child td { border-bottom: none; }
        .data-table tbody tr:hover { background: #fafaf9; }
        .actions-column { width: 220px; text-align: center; }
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
          color: #37352f;
          font-size: 13px;
          font-weight: 600;
          text-decoration: none;
        }
        .account-link:hover {
          color: var(--app-accent-hover);
        }
        .account-link:focus-visible {
          outline: 2px solid var(--app-accent-ring);
          outline-offset: 3px;
          border-radius: 4px;
        }
        .identity-subtitle, .muted { color: #787774; font-size: 12px; }
        .stack-cell { display: flex; flex-direction: column; gap: 3px; }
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
        .status-muted {
          background: rgba(55,53,47,0.09);
          color: #37352f;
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
          text-decoration: none;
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

        /* Modal — matches Extensions edit modal */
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
        .modal-section {
          grid-column: 1 / -1;
          margin: 4px 6px 14px;
          padding-top: 14px;
          border-top: 1px solid #f1f1ef;
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
        }
        .owner-access {
          display: flex;
          align-items: flex-end;
          padding-bottom: 8px;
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

        @media (max-width: 900px) {
          .page-shell { padding: 16px; }
          .page-header { flex-direction: column; }
          .toolbar { align-items: stretch; }
          .filter-group { width: 100%; }
          .modal-grid { grid-template-columns: 1fr; }
          .row-actions { flex-direction: column; align-items: stretch; }
        }
      `}</style>
    </>
  )
}

