'use client'

import { useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { useUser } from '@/hooks/use-user'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { isSuperAdmin } from '@/lib/permissions'
import { useAccountSettings, useSaveAccountSettings } from '@/hooks/use-account-settings'
import {
  useWebphoneDiagnose,
  WebphoneCheckStatus,
} from '@/hooks/use-interactions'

type WebphoneForm = {
  webphone_enabled: boolean
  webphone_ws_host: string
  webphone_ws_port: number
  webphone_ws_tls: boolean
  webphone_sip_domain: string
  webphone_rtp_start: number
  webphone_rtp_end: number
  webphone_stun_override: string
}

const emptyForm: WebphoneForm = {
  webphone_enabled: false,
  webphone_ws_host: '',
  webphone_ws_port: 8089,
  webphone_ws_tls: true,
  webphone_sip_domain: '',
  webphone_rtp_start: 10000,
  webphone_rtp_end: 20000,
  webphone_stun_override: '',
}

function badgeClass(status: WebphoneCheckStatus) {
  if (status === 'pass') return 'badge badge-ok'
  if (status === 'warn') return 'badge badge-warn'
  return 'badge badge-fail'
}
function badgeLabel(status: WebphoneCheckStatus) {
  if (status === 'pass') return 'OK'
  if (status === 'warn') return 'Check'
  return 'Failed'
}

export default function WebphoneSettingsPage() {
  const { status } = useSession()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const { data: currentUser, isLoading: isCurrentUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'webphone_settings.edit')
  const queryClient = useQueryClient()

  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const adminScope = useMemo(() => ({ userId: selectedUserId, accountId: selectedAccountId }), [selectedUserId, selectedAccountId])
  const { data: accountSettings, isLoading: isLoadingAccountSettings } = useAccountSettings(effectiveAccountId)
  const saveMutation = useSaveAccountSettings(effectiveAccountId)

  const [form, setForm] = useState<WebphoneForm>(emptyForm)
  const [message, setMessage] = useState<string | null>(null)
  const [messageType, setMessageType] = useState<'success' | 'error' | 'info'>('info')
  const [isSaving, setIsSaving] = useState(false)

  const wp = accountSettings?.freepbxSettings

  const diagnoseQuery = useWebphoneDiagnose(Boolean(effectiveAccountId) && Boolean(form.webphone_enabled), adminScope)

  useEffect(() => {
    if (!wp) return
    setForm({
      webphone_enabled: wp.webphone_enabled ?? false,
      webphone_ws_host: wp.webphone_ws_host || wp.ssh_host || '',
      webphone_ws_port: wp.webphone_ws_port || 8089,
      webphone_ws_tls: wp.webphone_ws_tls !== false,
      webphone_sip_domain: wp.webphone_sip_domain || '',
      webphone_rtp_start: wp.webphone_rtp_start || 10000,
      webphone_rtp_end: wp.webphone_rtp_end || 20000,
      webphone_stun_override: (wp.webphone_stun_override && wp.webphone_stun_override !== 'null' && wp.webphone_stun_override !== 'undefined')
        ? wp.webphone_stun_override
        : '',
    })
  }, [wp])

  const flash = (msg: string, type: 'success' | 'error' | 'info') => {
    setMessage(msg)
    setMessageType(type)
    if (type !== 'error') setTimeout(() => setMessage(null), 5000)
  }

  const signalingUrl = useMemo(() => {
    if (typeof window === 'undefined') return ''
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    return `${proto}://${window.location.host}/webphone-ws`
  }, [])

  const isResolvingPageAccess =
    status === 'loading'
    || isCurrentUserLoading
    || (status === 'authenticated' && !currentUser)
    || (!!currentUser && !isSuperAdmin(currentUser) && isPermsLoading)

  if (isResolvingPageAccess || isLoadingAccountSettings) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') { redirect('/login') }
  if (!isSuperAdmin(currentUser) && !hasPermission(myPermissions, 'webphone_settings.view')) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const saveSettings = async () => {
    setIsSaving(true)
    try {
      await saveMutation.mutateAsync({
        freepbxSettings: {
          webphone_enabled: form.webphone_enabled,
          webphone_ws_host: form.webphone_ws_host,
          webphone_ws_port: Number(form.webphone_ws_port) || 8089,
          webphone_ws_tls: form.webphone_ws_tls,
          webphone_sip_domain: form.webphone_sip_domain,
          webphone_rtp_start: Number(form.webphone_rtp_start) || 10000,
          webphone_rtp_end: Number(form.webphone_rtp_end) || 20000,
          webphone_stun_override: form.webphone_stun_override,
        },
      })
      queryClient.invalidateQueries({ queryKey: ['account-settings'] })
      flash('Webphone settings saved.', 'success')
    } catch (e: any) {
      flash(e?.response?.data?.error || e?.message || 'Failed to save settings', 'error')
    } finally {
      setIsSaving(false)
    }
  }

  const handleToggleEnabled = async (enabled: boolean) => {
    setForm((prev) => ({ ...prev, webphone_enabled: enabled }))
    try {
      await saveMutation.mutateAsync({ freepbxSettings: { webphone_enabled: enabled } })
      queryClient.invalidateQueries({ queryKey: ['account-settings'] })
    } catch (e: any) {
      setForm((prev) => ({ ...prev, webphone_enabled: !enabled }))
      flash(e?.response?.data?.error || 'Failed to update', 'error')
    }
  }

  const checks = diagnoseQuery.data?.checks || []

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <h1 className="page-title">Webphone</h1>
          <p className="page-subtitle">
            Enable the in-browser WebRTC softphone for this account and configure how it reaches
            the PBX. Once enabled here, turn the webphone on for individual users from the
            Extensions page — each enabled extension gets its own dedicated WebRTC endpoint.
            Signaling runs through WiseCall and voice media connects directly to the PBX.
          </p>
        </div>

        {message && <div className={`toast-message ${messageType}`}>{message}</div>}

        {/* Status / enable */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Webphone</div>
          </div>
          <div className="status-toggles">
            <div className="status-toggle-row">
              <label className={`toggle-control ${canEdit ? '' : 'toggle-disabled'}`}>
                <input
                  type="checkbox"
                  checked={form.webphone_enabled}
                  onChange={(e) => handleToggleEnabled(e.target.checked)}
                  disabled={!canEdit}
                />
                <span className="toggle-slider" />
                <span className="toggle-label">Webphone enabled for this account</span>
              </label>
              <span className="toggle-state">{form.webphone_enabled ? 'Enabled' : 'Disabled'}</span>
            </div>
          </div>
          <div className="card-footer">
            When enabled, an &quot;Enable Webphone&quot; option becomes available per-extension on the
            Extensions page.
          </div>
        </div>

        {/* Per-account connection settings */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">PBX Connection (this account)</div>
          </div>
          <p className="card-hint card-desc">
            These control how the webphone reaches this account&apos;s PBX. Defaults are derived from
            the account&apos;s Asterisk tenant.
          </p>
          <div className="field-grid field-grid-3">
            <div>
              <label className="field-label">PBX wss Host</label>
              <input
                className="field-input"
                value={form.webphone_ws_host}
                onChange={(e) => setForm({ ...form, webphone_ws_host: e.target.value })}
                disabled={!canEdit}
                placeholder="pbx.example.com"
              />
              <div className="field-hint">Hostname matching the PBX TLS certificate.</div>
            </div>
            <div>
              <label className="field-label">wss Port</label>
              <input
                className="field-input"
                type="number"
                value={form.webphone_ws_port}
                onChange={(e) => setForm({ ...form, webphone_ws_port: Number(e.target.value) })}
                disabled={!canEdit}
                placeholder="8089"
              />
              <div className="field-hint">Asterisk HTTPS/WSS port (default 8089).</div>
            </div>
            <div>
              <label className="field-label">SIP Domain</label>
              <input
                className="field-input"
                value={form.webphone_sip_domain}
                onChange={(e) => setForm({ ...form, webphone_sip_domain: e.target.value })}
                disabled={!canEdit}
                placeholder="(defaults to wss host)"
              />
              <div className="field-hint">Domain used in the SIP URI.</div>
            </div>
          </div>
          <div className="field-grid field-grid-3">
            <div>
              <label className="field-label">RTP Start Port</label>
              <input
                className="field-input"
                type="number"
                value={form.webphone_rtp_start}
                onChange={(e) => setForm({ ...form, webphone_rtp_start: Number(e.target.value) })}
                disabled={!canEdit}
              />
            </div>
            <div>
              <label className="field-label">RTP End Port</label>
              <input
                className="field-input"
                type="number"
                value={form.webphone_rtp_end}
                onChange={(e) => setForm({ ...form, webphone_rtp_end: Number(e.target.value) })}
                disabled={!canEdit}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <label className={`toggle-control ${canEdit ? '' : 'toggle-disabled'}`}>
                <input
                  type="checkbox"
                  checked={form.webphone_ws_tls}
                  onChange={(e) => setForm({ ...form, webphone_ws_tls: e.target.checked })}
                  disabled={!canEdit}
                />
                <span className="toggle-slider" />
                <span className="toggle-label">Use TLS (wss)</span>
              </label>
            </div>
          </div>
          <div className="field-grid field-grid-2">
            <div>
              <label className="field-label">STUN Override (optional)</label>
              <input
                className="field-input"
                value={form.webphone_stun_override}
                onChange={(e) => setForm({ ...form, webphone_stun_override: e.target.value })}
                disabled={!canEdit}
                placeholder="stun:stun.l.google.com:19302"
              />
              <div className="field-hint">Leave blank to use the global STUN server.</div>
            </div>
          </div>
          <div className="card-actions">
            <button className="btn-sm" onClick={saveSettings} disabled={!canEdit || isSaving}>
              {isSaving ? 'Saving...' : 'Save Connection Settings'}
            </button>
          </div>
        </div>

        {/* Diagnostics (account-wide PBX readiness) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Diagnostics</div>
            <div className="card-actions">
              <button className="btn-sm" onClick={() => diagnoseQuery.refetch()} disabled={!form.webphone_enabled || diagnoseQuery.isFetching}>
                {diagnoseQuery.isFetching ? 'Checking...' : 'Run Diagnostics'}
              </button>
            </div>
          </div>
          {!form.webphone_enabled ? (
            <p className="card-hint">Enable the webphone to run connectivity checks.</p>
          ) : diagnoseQuery.isLoading ? (
            <p className="card-hint">Running checks...</p>
          ) : diagnoseQuery.error ? (
            <p className="card-hint text-error">Failed to run diagnostics.</p>
          ) : (
            <table className="mini-table">
              <thead>
                <tr><th>Check</th><th>Status</th><th>Detail</th></tr>
              </thead>
              <tbody>
                {checks.map((c) => (
                  <tr key={c.id}>
                    <td>{c.label}</td>
                    <td><span className={badgeClass(c.status)}>{badgeLabel(c.status)}</span></td>
                    <td>{c.detail || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Global / infrastructure (read-only) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Global / Infrastructure</div>
          </div>
          <div className="card-detail">Signaling endpoint: <code>{signalingUrl}</code></div>
          <div className="card-hint">
            The signaling proxy is served from the app host (one certificate for all PBXs). STUN/TURN
            servers, the signaling URL override, and the proxy secret are configured via backend
            environment variables. Media connects directly from the browser to the PBX using DTLS-SRTP.
          </div>
        </div>
      </div>

      <style jsx>{`
        .settings-container { width: 100%; padding: 20px 32px 40px; }
        .page-header { margin-bottom: 28px; }
        .page-title { font-size: 18px; font-weight: 600; color: #1a1a1a; margin-bottom: 4px; }
        .page-subtitle { color: #787774; font-size: 13px; max-width: 760px; line-height: 1.5; }
        .toast-message { padding: 10px 14px; border-radius: 6px; font-size: 13px; margin-bottom: 16px; }
        .toast-message.success { background: #e6f4ea; color: #1e7b34; border: 1px solid #b4dfc2; }
        .toast-message.error { background: #fcebea; color: #b9382c; border: 1px solid #f5c6c3; }
        .toast-message.info { background: #f0f0f0; color: #37352f; border: 1px solid #e1e0dd; }
        .card { background: #fff; border: 1px solid #e5e4e2; border-radius: 8px; padding: 20px 24px; margin-bottom: 16px; }
        .card-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 4px; flex-wrap: wrap; }
        .card-title { font-size: 14px; font-weight: 600; color: #1a1a1a; }
        .card-actions { display: flex; gap: 8px; flex-wrap: wrap; }
        .card-hint { font-size: 12px; color: #787774; line-height: 1.5; }
        .card-desc { margin-bottom: 16px; }
        .card-detail { font-size: 13px; color: #37352f; margin-bottom: 8px; }
        .card-detail code { font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 12px; background: #f5f5f4; padding: 2px 6px; border-radius: 3px; }
        .card-footer { margin-top: 16px; padding-top: 12px; border-top: 1px solid #f0efed; font-size: 12px; color: #787774; line-height: 1.5; }
        .status-toggles { display: flex; flex-direction: column; gap: 10px; margin-bottom: 10px; }
        .status-toggle-row { display: flex; align-items: center; justify-content: space-between; }
        .toggle-state { font-size: 12px; color: #78756e; }
        .toggle-disabled { opacity: 0.45; pointer-events: none; }
        .field-grid { display: grid; gap: 14px; margin-bottom: 14px; }
        .field-grid-2 { grid-template-columns: 1fr 1fr; }
        .field-grid-3 { grid-template-columns: 1fr 1fr 1fr; }
        .field-label { display: block; font-size: 11px; font-weight: 600; color: #555; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 5px; }
        .field-input { width: 100%; padding: 9px 12px; border: 1px solid #e1e0dd; border-radius: 7px; font-size: 13px; color: #1a1a1a; background: #fff; }
        .field-input:focus { outline: none; border-color: #a1a09c; box-shadow: 0 0 0 1px #d6d5d2; }
        .field-input:disabled { background: #fafaf9; color: #a0a0a0; }
        .field-hint { font-size: 11px; color: #999; margin-top: 4px; line-height: 1.4; }
        .btn-sm { padding: 6px 12px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 12px; font-weight: 600; color: #37352f; cursor: pointer; white-space: nowrap; }
        .btn-sm:disabled { opacity: 0.55; cursor: not-allowed; }
        .toggle-control { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; position: relative; }
        .toggle-control input { position: absolute; opacity: 0; }
        .toggle-slider { width: 38px; height: 22px; background: #dcdad7; border-radius: 999px; position: relative; transition: background 0.2s; }
        .toggle-slider::after { content: ''; position: absolute; width: 16px; height: 16px; background: #fff; border-radius: 50%; top: 3px; left: 3px; transition: transform 0.2s; }
        .toggle-control input:checked + .toggle-slider { background: var(--app-accent); }
        .toggle-control input:checked + .toggle-slider::after { transform: translateX(16px); }
        .toggle-label { font-size: 13px; color: #37352f; }
        .mini-table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
        .mini-table th { text-align: left; font-weight: 600; color: #555; font-size: 11px; text-transform: uppercase; letter-spacing: 0.3px; padding: 6px 10px; border-bottom: 1px solid #e5e4e2; background: #fafaf9; }
        .mini-table td { padding: 7px 10px; border-bottom: 1px solid #f0efed; color: #37352f; vertical-align: middle; }
        .mini-table tr:last-child td { border-bottom: none; }
        .badge { display: inline-block; padding: 3px 9px; border-radius: 4px; font-size: 11px; font-weight: 500; letter-spacing: 0.2px; white-space: nowrap; }
        .badge-ok { background: var(--app-accent-soft-bg); color: var(--app-accent-hover); border: 1px solid var(--app-accent-soft-border); }
        .badge-warn { background: #fff8e1; color: #8a6d00; border: 1px solid #f5e6a3; }
        .badge-fail { background: #fcebea; color: #b9382c; border: 1px solid #f5c6c3; }
        .text-error { color: #b9382c; }
      `}</style>
    </DashboardLayout>
  )
}
