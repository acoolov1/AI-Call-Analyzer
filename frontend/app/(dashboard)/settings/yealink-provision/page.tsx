'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import { useQueryClient, useQuery } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import { Eye, EyeOff } from 'lucide-react'
import apiClient from '@/lib/api-client'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAccountSettings, useSaveAccountSettings } from '@/hooks/use-account-settings'
import { useGlobalProvisionSettings, useSaveGlobalProvisionSettings } from '@/hooks/use-global-provision-settings'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import type { ProvisionSettings } from '@/types/interaction'

interface ProvisionLogEntry {
  id: string
  mac: string
  deviceId: string | null
  extensions: string[]
  remoteIp: string
  status: string
  createdAt: string
}

function formatMacDisplay(mac: string) {
  if (!mac || mac.length !== 12) return mac
  return mac.match(/.{2}/g)!.join(':').toUpperCase()
}

function statusLabel(s: string) {
  switch (s) {
    case 'success': return 'Success'
    case 'auth_failed': return 'Auth Failed'
    case 'disabled': return 'Disabled'
    case 'error': return 'Error'
    default: return s
  }
}

function statusClass(s: string) {
  switch (s) {
    case 'success': return 'status-success'
    case 'auth_failed': return 'status-error'
    case 'disabled': return 'status-warn'
    case 'error': return 'status-error'
    default: return ''
  }
}

const LINE_KEY_LABELS = ['Line Key 1', 'Line Key 2', 'Line Key 3', 'Line Key 4']
const TRANSPORT_OPTIONS = [
  { value: 0, label: 'UDP' },
  { value: 1, label: 'TCP' },
  { value: 2, label: 'TLS' },
]

const defaultProvisionSettings: ProvisionSettings = {
  enabled: true,
  sipHost: '',
  defaultSipPort: 5060,
  defaultTransport: 0,
  defaultLineKeys: [true, false, false, false],
  defaultWebPassword: '',
  voicemailCode: '*97',
  authUsername: '',
  authPassword: '',
  firmwareUrl: '',
}

export default function YealinkProvisionSettingsPage() {
  const { data: session, status } = useSession()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const adminScope = { userId: selectedUserId, accountId: selectedAccountId }
  const { data: currentUser, isLoading: isCurrentUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'yealink_provision.edit')
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const { data: platform } = useResolvedPbxPlatform()
  const isAsterisk = platform === 'asterisk'
  const { data: accountSettings, isLoading: isLoadingAccountSettings, error: accountSettingsError } = useAccountSettings(effectiveAccountId)
  const saveAccountSettings = useSaveAccountSettings(effectiveAccountId)
  // Asterisk accounts use GLOBAL provision settings (no account/server scope).
  const { data: globalSettings } = useGlobalProvisionSettings({ enabled: isAsterisk })
  const saveGlobalSettings = useSaveGlobalProvisionSettings()
  const effectiveProvision = isAsterisk ? globalSettings?.provisionSettings : accountSettings?.provisionSettings
  const queryClient = useQueryClient()

  const [form, setForm] = useState({
    ...defaultProvisionSettings,
  })

  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState<'success' | 'error'>('success')
  const [showUsername, setShowUsername] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showWebPassword, setShowWebPassword] = useState(false)

  const { data: logsData, isLoading: isLogsLoading } = useQuery<{ logs: ProvisionLogEntry[]; total: number }>({
    queryKey: ['provision-logs', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      const url = buildApiUrl('/api/v1/yealink/provision-logs?limit=50', adminScope)
      const { data } = await apiClient.get(url)
      return data
    },
    refetchInterval: 30000,
  })

  useEffect(() => {
    if (effectiveProvision) {
      const ps = effectiveProvision
      setForm({
        enabled: ps.enabled !== false,
        sipHost: ps.sipHost || '',
        defaultSipPort: ps.defaultSipPort || 5060,
        defaultTransport: ps.defaultTransport ?? 0,
        defaultLineKeys: Array.isArray(ps.defaultLineKeys) ? ps.defaultLineKeys : [true, false, false, false],
        defaultWebPassword: ps.defaultWebPassword || '',
        voicemailCode: ps.voicemailCode || '*97',
        authUsername: ps.authUsername || '',
        authPassword: ps.authPassword || '',
        firmwareUrl: ps.firmwareUrl || '',
      })
    }
  }, [effectiveProvision])

  const isResolvingPageAccess =
    status === 'loading'
    || isCurrentUserLoading
    || (status === 'authenticated' && !currentUser)
    || (!!currentUser && !isSuperAdmin(currentUser) && isPermsLoading)

  if (isResolvingPageAccess || isLoadingAccountSettings) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  if (status === 'unauthenticated') {
    redirect('/login')
  }

  if (!isSuperAdmin(currentUser) && !hasPermission(myPermissions, 'yealink_provision.view')) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  if (accountSettingsError) {
    return (
      <DashboardLayout>
        <div className="page-header">
          <h1 className="page-title">Yealink Provision Server</h1>
          <p className="page-subtitle">Unable to load settings. Please refresh and try again.</p>
        </div>
      </DashboardLayout>
    )
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    setIsSaving(true)
    setMessage('')

    try {
      const payload: any = {
        provisionSettings: {
          enabled: form.enabled,
          sipHost: form.sipHost,
          defaultSipPort: Number(form.defaultSipPort) || 5060,
          defaultTransport: form.defaultTransport,
          defaultLineKeys: form.defaultLineKeys,
          defaultWebPassword: form.defaultWebPassword,
          voicemailCode: form.voicemailCode,
          firmwareUrl: form.firmwareUrl,
        },
      }

      payload.provisionSettings.authUsername = form.authUsername
      payload.provisionSettings.authPassword = form.authPassword

      if (isAsterisk) {
        await saveGlobalSettings.mutateAsync(payload)
      } else {
        await saveAccountSettings.mutateAsync(payload)
      }

      setMessage('Provision server settings saved successfully.')
      setMessageType('success')
      queryClient.invalidateQueries({ queryKey: ['user'] })
      queryClient.invalidateQueries({ queryKey: ['selected-user'] })
    } catch (error: any) {
      const msg = error.response?.data?.message || 'Failed to save provision settings.'
      setMessage(msg)
      setMessageType('error')
    } finally {
      setIsSaving(false)
      setTimeout(() => setMessage(''), 4000)
    }
  }

  const provisionBaseUrl = typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.host}/provision/`
    : '/provision/'

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Yealink Provision Server</h1>
            <p className="page-subtitle">
              {isAsterisk
                ? 'Global auto-provisioning defaults applied to all phones on the Asterisk platform.'
                : 'Configure auto-provisioning defaults and server controls for Yealink phones.'}
            </p>
          </div>
        </div>

        <form className="settings-section" onSubmit={handleSave}>
          {message && (
            <div className={`settings-message ${messageType}`}>
              {message}
            </div>
          )}

          {/* Server Controls */}
          <div className="settings-card">
            <div className="setting-item">
              <div className="setting-label">Provisioning Server</div>
              <label className="toggle-control">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm((p) => ({ ...p, enabled: e.target.checked }))}
                />
                <span className="toggle-slider" />
                <span className="toggle-label">
                  {form.enabled ? 'Enabled' : 'Disabled'}
                </span>
              </label>
              <div className="setting-hint">
                When disabled, phones requesting their config will receive a 404 response.
              </div>
            </div>

            <div className="setting-item">
              <div className="setting-label">Provision URL</div>
              <div className="url-row">
                <input
                  type="text"
                  className="text-input mono"
                  readOnly
                  value={provisionBaseUrl}
                />
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => navigator.clipboard.writeText(provisionBaseUrl)}
                >
                  Copy
                </button>
              </div>
              <div className="setting-hint">
                Paste this URL into the Yealink phone&apos;s auto-provision server URL. The phone appends its own MAC address automatically.
              </div>
            </div>
          </div>

          {/* SIP Defaults */}
          <div className="settings-card">
            <div className="setting-item">
              <div className="setting-label">SIP Defaults</div>
              <div className="setting-hint" style={{ marginBottom: '12px' }}>
                These defaults are used when generating config files for provisioned phones.
              </div>
              <div className="settings-grid">
                <div>
                  <div className="setting-label">SIP Server Host Override</div>
                  <input
                    type="text"
                    className="text-input"
                    placeholder={accountSettings?.freepbxSettings?.ssh_host || 'Uses FreePBX SSH host'}
                    value={form.sipHost}
                    onChange={(e) => setForm((p) => ({ ...p, sipHost: e.target.value }))}
                  />
                  <div className="setting-hint">
                    Leave blank to use the FreePBX SSH host.
                  </div>
                </div>
                <div>
                  <div className="setting-label">Default SIP Port</div>
                  <input
                    type="number"
                    className="text-input"
                    min={1}
                    max={65535}
                    value={form.defaultSipPort}
                    onChange={(e) => setForm((p) => ({ ...p, defaultSipPort: parseInt(e.target.value, 10) || 5060 }))}
                  />
                </div>
                <div>
                  <div className="setting-label">Default Transport</div>
                  <select
                    className="text-input"
                    value={form.defaultTransport}
                    onChange={(e) => setForm((p) => ({ ...p, defaultTransport: Number(e.target.value) }))}
                  >
                    {TRANSPORT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="setting-item">
              <div className="setting-label">Voicemail Access Code</div>
              <input
                type="text"
                className="text-input"
                value={form.voicemailCode}
                onChange={(e) => setForm((p) => ({ ...p, voicemailCode: e.target.value }))}
                style={{ maxWidth: '180px' }}
              />
              <div className="setting-hint">
                Dial code for voicemail (mapped to the phone&apos;s Message button). Default: *97
              </div>
            </div>
          </div>

          {/* New Provision Defaults */}
          <div className="settings-card">
            <div className="setting-item">
              <div className="setting-label">New Provision Defaults</div>
              <div className="setting-hint" style={{ marginBottom: '12px' }}>
                These values will be pre-filled when provisioning a new extension on the Extensions page.
              </div>

              <div className="setting-label">Default Line Keys</div>
              <div className="linekey-grid">
                {LINE_KEY_LABELS.map((label, idx) => (
                  <label key={idx} className="linekey-option">
                    <input
                      type="checkbox"
                      checked={form.defaultLineKeys[idx] ?? false}
                      onChange={(e) => {
                        const updated = [...form.defaultLineKeys]
                        updated[idx] = e.target.checked
                        setForm((p) => ({ ...p, defaultLineKeys: updated }))
                      }}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="setting-item">
              <div className="setting-label">Default Phone Web Password</div>
              <div style={{ position: 'relative', maxWidth: '300px' }}>
                <input
                  type={showWebPassword ? 'text' : 'password'}
                  className="text-input"
                  style={{ paddingRight: 36 }}
                  placeholder="Leave blank for no default"
                  value={form.defaultWebPassword}
                  onChange={(e) => setForm((p) => ({ ...p, defaultWebPassword: e.target.value }))}
                />
                <button
                  type="button"
                  onClick={() => setShowWebPassword((p) => !p)}
                  title={showWebPassword ? 'Hide' : 'Show'}
                  style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#a1a09c', padding: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4 }}
                >
                  {showWebPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <div className="setting-hint">
                Pre-filled as the phone web UI admin password when provisioning new extensions.
              </div>
            </div>
          </div>

          {/* Security */}
          <div className="settings-card">
            <div className="setting-item">
              <div className="setting-label">Security</div>
              <div className="settings-grid" style={{ maxWidth: '620px' }}>
                <div>
                  <div className="setting-label">Username</div>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showUsername ? 'text' : 'password'}
                      className="text-input"
                      style={{ paddingRight: 36 }}
                      placeholder="Not set"
                      value={form.authUsername}
                      onChange={(e) => setForm((p) => ({ ...p, authUsername: e.target.value }))}
                    />
                    <button
                      type="button"
                      onClick={() => setShowUsername((p) => !p)}
                      title={showUsername ? 'Hide' : 'Show'}
                      style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#a1a09c', padding: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4 }}
                    >
                      {showUsername ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
                <div>
                  <div className="setting-label">Password</div>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      className="text-input"
                      style={{ paddingRight: 36 }}
                      placeholder="Not set"
                      value={form.authPassword}
                      onChange={(e) => setForm((p) => ({ ...p, authPassword: e.target.value }))}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      title={showPassword ? 'Hide' : 'Show'}
                      style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#a1a09c', padding: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4 }}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="setting-hint" style={{ marginTop: '8px' }}>
                Enter the same username and password in the Yealink phone&apos;s Auto Provision settings. Leave both empty for open access.
              </div>
            </div>
          </div>

          {/* Advanced */}
          <div className="settings-card">
            <div className="setting-item">
              <div className="setting-label">Advanced</div>
              <div className="setting-label">Firmware Server URL</div>
              <input
                type="text"
                className="text-input"
                placeholder="https://example.com/firmware/"
                value={form.firmwareUrl}
                onChange={(e) => setForm((p) => ({ ...p, firmwareUrl: e.target.value }))}
              />
              <div className="setting-hint">
                Optional. If set, the firmware URL will be included in generated config files to point phones to a firmware upgrade server.
              </div>
            </div>
          </div>

          {/* Save Button */}
          <div className="form-actions">
            <button type="submit" className="primary-btn" disabled={isSaving || !canEdit}>
              {isSaving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>

        {/* Recent Provision Requests */}
        <div className="settings-section">
          <div className="settings-card">
            <div className="setting-item">
              <div className="setting-label">Recent Provision Requests</div>
              <div className="setting-hint" style={{ marginBottom: '12px' }}>
                Log of phones that have requested their config from this server.
                {logsData?.total ? ` (${logsData.total} total)` : ''}
              </div>

              {isLogsLoading && <div className="setting-hint">Loading...</div>}

              {!isLogsLoading && (!logsData?.logs || logsData.logs.length === 0) && (
                <div className="setting-hint">No provision requests yet.</div>
              )}

              {!isLogsLoading && logsData?.logs && logsData.logs.length > 0 && (
                <div className="logs-table-wrap">
                  <table className="logs-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>MAC Address</th>
                        <th>Extensions</th>
                        <th>IP Address</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logsData.logs.map((log) => (
                        <tr key={log.id}>
                          <td className="cell-nowrap">{new Date(log.createdAt).toLocaleString()}</td>
                          <td className="cell-mono">{formatMacDisplay(log.mac)}</td>
                          <td title={(log.extensions || []).join(', ')}>
                            {(log.extensions || []).length ? (log.extensions || []).join(', ') : '\u2014'}
                          </td>
                          <td className="cell-mono">{log.remoteIp}</td>
                          <td><span className={`status-badge ${statusClass(log.status)}`}>{statusLabel(log.status)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style jsx>{`
        .settings-container {
          width: 100%;
          padding: 18px 32px 32px;
        }
        .page-header {
          margin-bottom: 24px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
        }
        .page-title {
          font-size: 17px;
          font-weight: 600;
          color: #2f2f2f;
          margin-bottom: 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
        }
        .settings-section {
          background: #ffffff;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          padding: 24px;
          margin-bottom: 24px;
        }
        .settings-card {
          display: flex;
          flex-direction: column;
          gap: 0;
        }
        .setting-item {
          padding: 18px 0;
          border-bottom: 1px solid #f1f1ef;
        }
        .setting-item:first-child {
          padding-top: 0;
        }
        .setting-item:last-child {
          padding-bottom: 0;
          border-bottom: none;
        }
        .setting-label {
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 8px;
          letter-spacing: 0.4px;
          text-transform: uppercase;
        }
        .setting-hint {
          font-size: 12px;
          color: #787774;
          line-height: 1.5;
          margin-top: 6px;
        }
        .setting-hint code {
          background: #f7f6f3;
          padding: 2px 6px;
          border-radius: 3px;
          font-size: 11px;
          color: #37352f;
        }
        .settings-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          gap: 16px;
          margin-top: 12px;
        }
        .text-input,
        select.text-input {
          width: 100%;
          padding: 10px 12px;
          border: 1px solid #e1e0dd;
          border-radius: 6px;
          font-size: 14px;
        }
        .text-input:focus,
        select.text-input:focus {
          outline: none;
          border-color: #a1a09c;
          box-shadow: 0 0 0 1px #d6d5d2;
        }
        .text-input.mono {
          font-family: 'SF Mono', 'Fira Code', 'Fira Mono', Menlo, monospace;
          font-size: 13px;
        }
        .toggle-control {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          cursor: pointer;
          position: relative;
        }
        .toggle-control input {
          position: absolute;
          opacity: 0;
        }
        .toggle-slider {
          width: 42px;
          height: 24px;
          background: #dcdad7;
          border-radius: 999px;
          position: relative;
          transition: background 0.2s ease;
        }
        .toggle-slider::after {
          content: '';
          position: absolute;
          width: 18px;
          height: 18px;
          background: #ffffff;
          border-radius: 50%;
          top: 3px;
          left: 3px;
          transition: transform 0.2s ease;
        }
        .toggle-control input:checked + .toggle-slider {
          background: var(--app-accent);
        }
        .toggle-control input:checked + .toggle-slider::after {
          transform: translateX(18px);
        }
        .toggle-label {
          font-size: 13px;
          color: #37352f;
        }
        .url-row {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .url-row .text-input {
          flex: 1;
        }
        .ghost-btn {
          padding: 10px 20px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 6px;
          font-size: 14px;
          color: #37352f;
          cursor: pointer;
          min-width: 80px;
          text-align: center;
          white-space: nowrap;
        }
        .ghost-btn:hover {
          border-color: #d1d1cf;
          background: #f7f6f3;
        }
        .primary-btn {
          background: var(--app-accent);
          color: #fff;
          border: none;
          border-radius: 6px;
          padding: 12px 20px;
          font-size: 14px;
          cursor: pointer;
        }
        .primary-btn:hover:not(:disabled) {
          background: var(--app-accent-hover);
        }
        .primary-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .link-btn {
          margin-top: 6px;
          background: none;
          border: none;
          color: var(--app-accent);
          font-size: 12px;
          cursor: pointer;
          padding: 0;
        }
        .linekey-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
          max-width: 280px;
        }
        .linekey-option {
          display: flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
          font-size: 13px;
          color: #37352f;
        }
        .linekey-option input[type="checkbox"] {
          width: 16px;
          height: 16px;
          accent-color: var(--app-accent);
        }
        .settings-message {
          margin-bottom: 16px;
          padding: 12px 14px;
          border-radius: 6px;
          font-size: 13px;
        }
        .settings-message.success {
          background: #e6f4ea;
          color: #1e7b34;
          border: 1px solid #b4dfc2;
        }
        .settings-message.error {
          background: #fcebea;
          color: #b9382c;
          border: 1px solid #f5c6c3;
        }
        .form-actions {
          display: flex;
          justify-content: flex-end;
          margin-top: 12px;
        }
        .logs-table-wrap {
          overflow-x: auto;
          margin-top: 4px;
        }
        .logs-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
        }
        .logs-table th {
          text-align: left;
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          padding: 8px 10px;
          border-bottom: 1px solid #e9e9e7;
        }
        .logs-table td {
          padding: 8px 10px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
        }
        .logs-table tbody tr:hover {
          background: #f7f6f3;
        }
        .cell-nowrap {
          white-space: nowrap;
          font-size: 12px;
          color: #787774;
        }
        .cell-mono {
          font-family: 'SF Mono', 'Fira Code', 'Fira Mono', Menlo, monospace;
          font-size: 12px;
        }
        .status-badge {
          display: inline-block;
          padding: 2px 8px;
          border-radius: 4px;
          font-size: 11px;
          font-weight: 600;
        }
        .status-success {
          background: #e6f4ea;
          color: #1e7b34;
        }
        .status-error {
          background: #fcebea;
          color: #b9382c;
        }
        .status-warn {
          background: #fff3cd;
          color: #856404;
        }
        @media (max-width: 768px) {
          .page-header {
            flex-direction: column;
            align-items: flex-start;
          }
          .settings-section {
            padding: 16px;
          }
        }
      `}</style>
    </DashboardLayout>
  )
}
