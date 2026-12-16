'use client'

import { useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import ServerFirewallCard from '@/components/console/servers/ServerFirewallCard'
import ServerFail2banCard from '@/components/console/servers/ServerFail2banCard'
import ServerTrunksCard from '@/components/console/servers/ServerTrunksCard'
import ServerLogsCard from '@/components/console/servers/ServerLogsCard'
import ServerResourcesCard from '@/components/console/servers/ServerResourcesCard'
import ServerTlsCard from '@/components/console/servers/ServerTlsCard'
import ServerSipSettingsCard from '@/components/console/servers/ServerSipSettingsCard'
import StatusDot from '@/components/ui/StatusDot'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskServers,
  useCreateAsteriskServer,
  useDeleteAsteriskServer,
  useCheckAsteriskServerHealth,
  useProvisionAsteriskServer,
  useSetServerSignups,
} from '@/hooks/use-asterisk-servers'
import { useServerSectionStatus } from '@/hooks/use-asterisk-section-status'
import type { AsteriskServer, AsteriskServerInput, AsteriskServerStatus, AsteriskHealthSnapshot } from '@wisecall/types'
import { Plus, RefreshCw, Rocket, Trash, UserPlus, Server as ServerIcon } from 'lucide-react'

/**
 * Live server timezone, shown at the start of the server's subtle meta line. Sourced from the
 * shared section-status probe (React-Query-deduped with the section dots — no extra call).
 * Only queries provisioned servers; renders nothing until the box answers.
 */
function ServerTimezoneInfo({ server }: { server: AsteriskServer }) {
  const provisioned = server.status !== 'new' && server.status !== 'provisioning'
  const { data } = useServerSectionStatus(server.id, { enabled: provisioned })
  if (!data?.timezone) return null
  return <>{data.timezone} · </>
}

const STATUS_LABELS: Record<AsteriskServerStatus, string> = {
  online: 'Online',
  degraded: 'Degraded',
  provisioning: 'Provisioning',
  offline: 'Offline',
  new: 'New',
}

const emptyForm: AsteriskServerInput = {
  name: '',
  sshHost: '',
  sshPort: 22,
  sshUsername: 'root',
  sshPrivateKey: '',
  sshPassphrase: '',
  baseDomain: '',
  targetVersion: '22',
  maxTenants: 50,
}

export default function AsteriskServersPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const superAdmin = isSuperAdmin(currentUser)
  const canView = superAdmin || hasPermission(myPermissions, 'asterisk_servers.view')
  const canEdit = superAdmin || hasPermission(myPermissions, 'asterisk_servers.edit')
  const canDelete = superAdmin || hasPermission(myPermissions, 'asterisk_servers.delete')

  const { data: servers, isLoading, error } = useAsteriskServers({ enabled: canView })
  const createMutation = useCreateAsteriskServer()
  const deleteMutation = useDeleteAsteriskServer()
  const healthMutation = useCheckAsteriskServerHealth()
  const provisionMutation = useProvisionAsteriskServer()
  const signupsMutation = useSetServerSignups()

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<AsteriskServerInput>(emptyForm)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null)
  const [health, setHealth] = useState<Record<string, AsteriskHealthSnapshot>>({})
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  if (status === 'loading' || isUserLoading) {
    return <div />
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!canView) {
    if (!isPermsLoading) redirect('/console')
    return null
  }

  const set = (k: keyof AsteriskServerInput, v: string | number) => setForm((prev) => ({ ...prev, [k]: v }))

  const handleCreate = async () => {
    setMessage(null)
    if (!form.name || !form.sshHost || !form.baseDomain) {
      setMessage({ text: 'Name, SSH host and base domain are required.', type: 'error' })
      return
    }
    try {
      await createMutation.mutateAsync(form)
      setForm(emptyForm)
      setShowForm(false)
      setMessage({ text: 'Server registered. Run Provision to install and harden Asterisk.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to register server.', type: 'error' })
    }
  }

  const handleHealth = async (id: string) => {
    setBusyId(id)
    setMessage(null)
    try {
      const snap = await healthMutation.mutateAsync(id)
      setHealth((prev) => ({ ...prev, [id]: snap }))
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Health check failed.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleProvision = async (id: string) => {
    setBusyId(id)
    setMessage(null)
    try {
      // Returns immediately; the fleet list polls for live progress while status is 'provisioning'.
      await provisionMutation.mutateAsync(id)
      setMessage({
        text: 'Provisioning started. This runs in the background (several minutes — building Asterisk from source). Progress updates below automatically.',
        type: 'info',
      })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Could not start provisioning.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleSignups = async (server: AsteriskServer) => {
    setBusyId(server.id)
    setMessage(null)
    try {
      await signupsMutation.mutateAsync({ id: server.id, enabled: !server.acceptsSignups })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to update sign-ups.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (id: string) => {
    setBusyId(id)
    try {
      await deleteMutation.mutateAsync(id)
      setConfirmDelete(null)
      setConfirmText('')
      setMessage({ text: 'Server removed.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to remove server.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const PHASE_LABELS: Record<string, string> = {
    starting: 'Starting…',
    uploading: 'Uploading scripts…',
    bootstrap: 'Installing Asterisk 22 (building from source)…',
    tls: 'Configuring TLS + transports…',
    security: 'Hardening (AMI/ARI, firewall, fail2ban)…',
    done: 'Finishing up…',
  }

  const renderProvision = (server: AsteriskServer) => {
    const prov = (server.lastHealth as AsteriskHealthSnapshot)?.provision
    if (!prov) return null
    if (server.status === 'provisioning' || prov.status === 'running') {
      const label = PHASE_LABELS[prov.phase || ''] || prov.phase || 'Provisioning…'
      const step = typeof prov.index === 'number' && prov.total ? ` (step ${Math.min(prov.index + 1, prov.total)}/${prov.total})` : ''
      return (
        <div style={{ marginTop: 6, fontSize: 12, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <RefreshCw size={12} className="spin" /> {label}{step}
        </div>
      )
    }
    if (prov.status === 'failed') {
      return (
        <div style={{ marginTop: 6, fontSize: 12, color: '#b91c1c', whiteSpace: 'pre-wrap' }}>
          Provisioning failed{prov.phase ? ` during “${prov.phase}”` : ''}{prov.error ? `: ${prov.error}` : ''}
        </div>
      )
    }
    return null
  }

  const renderChecks = (server: AsteriskServer) => {
    const snap = health[server.id] || (server.lastHealth as AsteriskHealthSnapshot)
    const checks = snap?.checks
    if (!checks) return <span style={{ fontSize: 12, color: '#9ca3af' }}>Not checked yet</span>
    return (
      <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <StatusDot on={checks.ssh?.ok} label="SSH" />
        <StatusDot on={checks.version?.ok} label={`Version${checks.version?.detected ? ` ${checks.version.detected}` : ''}`} />
        <StatusDot on={checks.include?.ok} label="Include" />
        <StatusDot on={checks.ami?.ok} label="AMI" />
      </div>
    )
  }

  const notConfigured = (error as { response?: { status?: number } } | null)?.response?.status === 400
  const deleteTarget = servers?.find((s) => s.id === confirmDelete) ?? null

  return (
    <>
      <div className="settings-container">
        <div className="page-header">
          <div className="page-header-text">
            <h1 className="page-title">Asterisk Servers</h1>
            <p className="page-subtitle">
              Manage the fleet of shared, multi-tenant Asterisk servers. Register a Debian 12 host, then
              provision it to install Asterisk 22, harden it, and lay down the wisecall config tree.
            </p>
          </div>
          {canEdit && (
            <div className="header-actions">
              <button className="primary-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setShowForm((v) => !v)}>
                <Plus size={16} /> Add Server
              </button>
            </div>
          )}
        </div>

        <div className="settings-content">
          {message && <div className={`settings-message ${message.type}`}>{message.text}</div>}
          {notConfigured && (
            <div className="settings-message info">
              The Asterisk database is not configured. Set <code>ASTERISK_DATABASE_URL</code> and run
              <code> pnpm --filter @wisecall/backend setup-asterisk-db</code> on the backend.
            </div>
          )}

          {canEdit && showForm && (
            <div className="settings-section">
              <h2 className="section-title">Register a Server</h2>
              <div className="settings-grid" style={{ gap: 16 }}>
                <div>
                  <label className="setting-label">Name</label>
                  <input className="text-input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="ast-eu-1" />
                </div>
                <div>
                  <label className="setting-label">Base Domain</label>
                  <input className="text-input" value={form.baseDomain} onChange={(e) => set('baseDomain', e.target.value)} placeholder="pbx.wisecall.co" />
                </div>
                <div>
                  <label className="setting-label">SSH Host</label>
                  <input className="text-input" value={form.sshHost} onChange={(e) => set('sshHost', e.target.value)} placeholder="203.0.113.10" />
                </div>
                <div>
                  <label className="setting-label">SSH Port</label>
                  <input className="text-input" type="number" value={form.sshPort} onChange={(e) => set('sshPort', Number(e.target.value))} />
                </div>
                <div>
                  <label className="setting-label">SSH Username</label>
                  <input className="text-input" value={form.sshUsername} onChange={(e) => set('sshUsername', e.target.value)} />
                </div>
                <div>
                  <label className="setting-label">Target Asterisk Version</label>
                  <select className="select-input" value={form.targetVersion} onChange={(e) => set('targetVersion', e.target.value)}>
                    <option value="22">22 (LTS)</option>
                    <option value="24">24 (not yet supported)</option>
                  </select>
                </div>
                <div>
                  <label className="setting-label">Max Tenants</label>
                  <input className="text-input" type="number" value={form.maxTenants} onChange={(e) => set('maxTenants', Number(e.target.value))} />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label className="setting-label">SSH Private Key</label>
                  <textarea
                    className="text-input"
                    rows={5}
                    style={{ fontFamily: 'monospace', width: '100%' }}
                    value={form.sshPrivateKey}
                    onChange={(e) => set('sshPrivateKey', e.target.value)}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  />
                </div>
                <div>
                  <label className="setting-label">Key Passphrase (optional)</label>
                  <input className="text-input" type="password" value={form.sshPassphrase} onChange={(e) => set('sshPassphrase', e.target.value)} />
                </div>
              </div>
              <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <button className="primary-btn" onClick={handleCreate} disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Saving…' : 'Register Server'}
                </button>
                <button className="ghost-btn" onClick={() => { setShowForm(false); setForm(emptyForm) }}>Cancel</button>
              </div>
              <p className="page-subtitle" style={{ marginTop: 12 }}>
                AMI and ARI credentials are generated automatically during provisioning and locked to
                localhost plus the wisecall control IP.
              </p>
            </div>
          )}

          <div className="settings-section">
            <h2 className="section-title">Fleet</h2>
            {isLoading ? (
              <p className="page-subtitle">Loading servers…</p>
            ) : (servers || []).length === 0 ? (
              <p className="page-subtitle">No servers registered yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {(servers || []).map((server) => {
                  const isProvisioning = server.status === 'provisioning'
                  const snap = health[server.id] || (server.lastHealth as AsteriskHealthSnapshot | undefined)
                  return (
                  <div key={server.id} className="info-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'nowrap' }}>
                      <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <ServerIcon size={16} /> {server.name}
                          <StatusDot on={server.status === 'online'} title={STATUS_LABELS[server.status] || 'Unknown'} />
                          {server.acceptsSignups && (
                            <span className="signups-badge" title="New sign-ups from the public sign-up form are placed on this server">
                              New sign-ups
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 13, color: '#6b7280', marginTop: 2 }}>
                          <ServerTimezoneInfo server={server} />
                          {server.sshUsername}@{server.sshHost}:{server.sshPort} · {server.baseDomain} ·
                          {' '}Asterisk {server.asteriskVersion || `target ${server.targetVersion}`} ·
                          {snap?.osVersion ? ` ${snap.osVersion} ·` : ''}
                          {snap?.kernelVersion ? ` ${snap.kernelVersion} ·` : ''}
                          {' '}{server.tenantCount ?? 0}/{server.maxTenants} tenants
                          {server.provisionedAt ? ` · Provisioned ${new Date(server.provisionedAt).toLocaleDateString()}` : ''}
                        </div>
                        {renderChecks(server)}
                        {renderProvision(server)}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flexShrink: 0, justifyContent: 'flex-end' }}>
                        <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => handleHealth(server.id)} disabled={busyId === server.id || isProvisioning}>
                          <RefreshCw size={14} /> Check Health
                        </button>
                        {canEdit && (
                          <>
                            {!server.provisionedAt && (
                              <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => handleProvision(server.id)} disabled={busyId === server.id || isProvisioning}>
                                <Rocket size={14} /> {isProvisioning ? 'Provisioning…' : 'Provision'}
                              </button>
                            )}
                            <button
                              className="ghost-btn"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                              onClick={() => handleSignups(server)}
                              disabled={busyId === server.id}
                              title={server.acceptsSignups ? 'Stop placing new sign-ups on this server' : 'Place new sign-ups on this server'}
                            >
                              <UserPlus size={14} /> {server.acceptsSignups ? 'Stop Sign-ups' : 'Take Sign-ups'}
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#b91c1c' }} onClick={() => { setConfirmDelete(server.id); setConfirmText('') }} disabled={busyId === server.id || isProvisioning}>
                            <Trash size={14} /> Delete
                          </button>
                        )}
                      </div>
                    </div>

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerResourcesCard server={server} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerTlsCard server={server} canEdit={canEdit} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerFirewallCard server={server} canEdit={canEdit} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerFail2banCard server={server} canEdit={canEdit} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerLogsCard server={server} canEdit={canEdit} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerSipSettingsCard server={server} canEdit={canEdit} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerTrunksCard server={server} canEdit={canEdit} canDelete={canDelete} />
                    )}

                  </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => { setConfirmDelete(null); setConfirmText('') }}>
          <div className="modal modal-narrow" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">Delete Server Permanently</div>
            <p className="modal-body">
              Remove <strong>{deleteTarget.name}</strong> and its records (system trunks, their tenant
              connections, and TLS state) from wisecall. Servers with tenants cannot be deleted — move or
              remove them first. This cannot be undone.
            </p>
            <label className="modal-field">
              <span>Type server name to confirm</span>
              <input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={deleteTarget.name}
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && confirmText.trim() === deleteTarget.name && busyId !== deleteTarget.id) handleDelete(deleteTarget.id) }}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="ghost-btn" onClick={() => { setConfirmDelete(null); setConfirmText('') }}>
                Cancel
              </button>
              <button
                type="button"
                className="delete-btn"
                disabled={busyId === deleteTarget.id || confirmText.trim() !== deleteTarget.name}
                onClick={() => handleDelete(deleteTarget.id)}
              >
                {busyId === deleteTarget.id ? 'Deleting...' : 'Delete Server'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .settings-container { width: 100%; padding: 18px 32px 32px; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
        .page-header-text { min-width: 0; flex: 1 1 auto; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; line-height: 1.5; }
        .header-actions { display: flex; gap: 12px; flex-shrink: 0; flex-wrap: nowrap; }
        .settings-message { padding: 12px 16px; border-radius: 8px; font-size: 14px; margin-bottom: 24px; border: 1px solid; }
        .settings-message.success { background: #d4edda; border-color: #c3e6cb; color: #155724; }
        .settings-message.error { background: #f8d7da; border-color: #f5c6cb; color: #721c24; }
        .settings-message.info { background: #d1ecf1; border-color: #bee5eb; color: #0c5460; }
        .settings-message code { background: rgba(0,0,0,0.06); padding: 1px 5px; border-radius: 3px; font-family: monospace; font-size: 12px; }
        .settings-section { background: #ffffff; border: 1px solid #e9e9e7; border-radius: 6px; padding: 24px; margin-bottom: 24px; }
        .section-title { font-size: 15px; font-weight: 600; color: #2f2f2f; margin-bottom: 16px; }
        .settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-top: 12px; }
        .setting-label { display: block; font-size: 11px; font-weight: 600; color: #787774; margin-bottom: 6px; letter-spacing: 0.4px; text-transform: uppercase; }
        .text-input, .select-input { width: 100%; padding: 10px 12px; border: 1px solid #e1e0dd; border-radius: 6px; font-size: 14px; font-family: inherit; }
        .text-input:focus, .select-input:focus { outline: none; border-color: #a1a09c; box-shadow: 0 0 0 1px #d6d5d2; }
        .primary-btn { background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 6px; padding: 12px 20px; font-size: 14px; cursor: pointer; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn { padding: 8px 14px; border: 1px solid #d7d5d1; background: #fff; border-radius: 6px; font-size: 13px; color: #37352f; cursor: pointer; text-align: center; text-decoration: none; }
        .ghost-btn:hover { background: #fcfcfb; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .signups-badge { font-size: 11px; font-weight: 500; color: var(--app-accent); background: var(--app-accent-soft-bg); border-radius: 999px; padding: 2px 8px; }
        .info-card { padding: 16px; background-color: #ffffff; border-radius: 8px; border: 1px solid #e9e9e7; }

        /* Delete confirmation — match the Accounts "Delete Account" modal */
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 640px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal.modal-narrow { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { margin: 0 0 16px; color: #37352f; font-size: 14px; line-height: 1.6; padding: 0 6px; }
        .modal-field { margin-bottom: 16px; padding: 0 6px; }
        .modal-field span { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .modal-field input { width: 100%; border: 1px solid #e9e9e7; border-radius: 6px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .modal-field input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }
        .modal-actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn { padding: 8px 16px; border: 1px solid #f0b8b4; background: #fff; border-radius: 6px; font-size: 13px; color: #b91c1c; cursor: pointer; font-family: inherit; }
        .delete-btn:hover:not(:disabled) { background: #fce8e6; }
        .delete-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        :global(.spin) { animation: wc-spin 1s linear infinite; }
        @keyframes wc-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </>
  )
}
