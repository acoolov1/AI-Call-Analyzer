'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import ServerFirewallCard from '@/components/ServerFirewallCard'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskServers,
  useCreateAsteriskServer,
  useDeleteAsteriskServer,
  useCheckAsteriskServerHealth,
  useProvisionAsteriskServer,
  useVerifyServerDns,
  useIssueServerCert,
} from '@/hooks/use-asterisk-servers'
import type { AsteriskServer, AsteriskServerInput, AsteriskServerStatus, AsteriskHealthSnapshot, AsteriskDnsVerifyResult } from '@/lib/asterisk'
import { ArrowLeft, Plus, RefreshCw, Rocket, Trash, Server as ServerIcon, ShieldCheck, Lock, Check, Copy } from 'lucide-react'

function StatusBadge({ status }: { status: AsteriskServerStatus }) {
  const map: Record<string, { label: string; color: string; bg: string }> = {
    online: { label: 'Online', color: '#15803d', bg: '#dcfce7' },
    degraded: { label: 'Degraded', color: '#b45309', bg: '#fef3c7' },
    provisioning: { label: 'Provisioning', color: '#1d4ed8', bg: '#dbeafe' },
    offline: { label: 'Offline', color: '#b91c1c', bg: '#fee2e2' },
    new: { label: 'New', color: '#6b7280', bg: '#f3f4f6' },
  }
  const s = map[status] || map.new
  return (
    <span style={{ display: 'inline-block', padding: '2px 10px', borderRadius: 9999, fontSize: 12, fontWeight: 600, color: s.color, background: s.bg }}>
      {s.label}
    </span>
  )
}

function CheckDot({ ok, label }: { ok?: boolean; label: string }) {
  const color = ok === undefined ? '#9ca3af' : ok ? '#16a34a' : '#dc2626'
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, marginRight: 10 }}>
      <span style={{ width: 8, height: 8, borderRadius: 9999, background: color, display: 'inline-block' }} />
      {label}
    </span>
  )
}

function slugifyName(name: string): string {
  return (name || 'node')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'node'
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="copy-chip"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1200) } catch { /* noop */ }
      }}
      title="Copy"
    >
      <code>{value}</code>
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  )
}

/**
 * Per-server TLS card: shows cert status, and (when not yet secured) the exact DNS
 * A-record to add, a DNS-verify gate, and the one-click issue button.
 */
function ServerTlsCard({ server }: { server: AsteriskServer }) {
  const verifyMutation = useVerifyServerDns()
  const issueMutation = useIssueServerCert()
  const suggested = server.tlsFqdn || `${slugifyName(server.name)}.${server.baseDomain}`
  const [fqdn, setFqdn] = useState(suggested)
  const [verify, setVerify] = useState<AsteriskDnsVerifyResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  const active = server.tlsStatus === 'active'
  const expiry = server.tlsExpiresAt ? new Date(server.tlsExpiresAt) : null
  const expired = expiry ? expiry.getTime() < Date.now() : false

  const handleVerify = async () => {
    setError(null)
    try {
      const res = await verifyMutation.mutateAsync({ id: server.id, fqdn })
      setVerify(res)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setError(err.response?.data?.message || 'DNS check failed.')
    }
  }

  const handleIssue = async () => {
    setError(null)
    try {
      await issueMutation.mutateAsync({ id: server.id, fqdn })
      setOpen(false)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setError(err.response?.data?.message || 'Certificate issuance failed.')
    }
  }

  const canIssue = Boolean(verify?.matches) && !issueMutation.isPending

  return (
    <div className="tls-card">
      <div className="tls-head">
        <span className="tls-title">
          {active ? <ShieldCheck size={14} color="#16a34a" /> : <Lock size={14} color="#9ca3af" />}
          TLS Certificate
        </span>
        {active ? (
          <span className="tls-status ok">
            Secured · {server.tlsFqdn}
            {expiry && <> · {expired ? <span style={{ color: '#b91c1c' }}>expired {expiry.toLocaleDateString()}</span> : <>expires {expiry.toLocaleDateString()}</>}</>}
          </span>
        ) : server.tlsStatus === 'error' ? (
          <span className="tls-status err">Last attempt failed</span>
        ) : (
          <span className="tls-status none">Self-signed (ARI not yet trusted)</span>
        )}
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : active ? 'Renew / change' : 'Set up'}
        </button>
      </div>

      {open && (
        <div className="tls-body">
          <label className="setting-label">Node FQDN</label>
          <input className="text-input" value={fqdn} onChange={(e) => { setFqdn(e.target.value.trim()); setVerify(null) }} placeholder={`node1.${server.baseDomain}`} />

          <div className="dns-hint">
            <span className="dns-hint-label">Before issuing, add this DNS record at your DNS provider, then verify:</span>
            <div className="dns-row">
              <CopyField value={fqdn} /> <span className="dns-arrow">→</span> <span className="dns-type">A</span> <span className="dns-arrow">→</span> <CopyField value={server.sshHost} />
            </div>
            <span className="dns-note">DNS can take a few minutes to propagate.</span>
          </div>

          <div className="tls-actions">
            <button className="ghost-btn" onClick={handleVerify} disabled={verifyMutation.isPending || !fqdn}>
              {verifyMutation.isPending ? 'Checking DNS…' : 'Verify DNS'}
            </button>
            <button className="primary-btn" onClick={handleIssue} disabled={!canIssue} title={!verify?.matches ? 'Verify DNS first' : 'Issue certificate'}>
              {issueMutation.isPending ? 'Issuing… (~1 min)' : active ? 'Re-issue certificate' : 'Issue certificate'}
            </button>
          </div>

          {verify && (
            <div className={`dns-result ${verify.matches ? 'ok' : 'bad'}`}>
              {verify.matches
                ? <><Check size={13} /> {verify.fqdn} resolves to {verify.expectedIp} — ready to issue.</>
                : <>{verify.fqdn} {verify.resolvedIps.length ? `resolves to ${verify.resolvedIps.join(', ')}` : 'has no A record yet'}, but should point to {verify.expectedIp}. Add/fix the record and re-verify.</>}
            </div>
          )}

          {(error || (server.tlsStatus === 'error' && server.tlsLastError)) && (
            <pre className="tls-error">{error || server.tlsLastError}</pre>
          )}
        </div>
      )}
    </div>
  )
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
  const canManage = superAdmin || hasPermission(myPermissions, 'asterisk_servers.manage')

  const { data: servers, isLoading, error } = useAsteriskServers({ enabled: canManage })
  const createMutation = useCreateAsteriskServer()
  const deleteMutation = useDeleteAsteriskServer()
  const healthMutation = useCheckAsteriskServerHealth()
  const provisionMutation = useProvisionAsteriskServer()

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<AsteriskServerInput>(emptyForm)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null)
  const [health, setHealth] = useState<Record<string, AsteriskHealthSnapshot>>({})
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  if (status === 'loading' || isUserLoading) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!canManage) {
    if (!isPermsLoading) redirect('/home')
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

  const handleDelete = async (id: string) => {
    setBusyId(id)
    try {
      await deleteMutation.mutateAsync(id)
      setConfirmDelete(null)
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
      <div style={{ marginTop: 6 }}>
        <CheckDot ok={checks.ssh?.ok} label="SSH" />
        <CheckDot ok={checks.version?.ok} label={`Version${checks.version?.detected ? ` ${checks.version.detected}` : ''}`} />
        <CheckDot ok={checks.include?.ok} label="Include" />
        <CheckDot ok={checks.ami?.ok} label="AMI" />
        <CheckDot ok={checks.ari?.ok} label="ARI" />
      </div>
    )
  }

  const notConfigured = (error as { response?: { status?: number } } | null)?.response?.status === 400

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Asterisk Servers</h1>
            <p className="page-subtitle">
              Manage the fleet of shared, multi-tenant Asterisk servers. Register a Debian 12 host, then
              provision it to install Asterisk 22, harden it, and lay down the wisecall config tree.
            </p>
          </div>
          <div className="header-actions" style={{ display: 'flex', gap: 8 }}>
            <Link href="/settings/asterisk" className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ArrowLeft size={16} /> Back
            </Link>
            <button className="primary-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setShowForm((v) => !v)}>
              <Plus size={16} /> Add Server
            </button>
          </div>
        </div>

        <div className="settings-content">
          {message && <div className={`settings-message ${message.type}`}>{message.text}</div>}
          {notConfigured && (
            <div className="settings-message info">
              The Asterisk database is not configured. Set <code>ASTERISK_DATABASE_URL</code> and run
              <code> npm run setup-asterisk-db</code> on the backend.
            </div>
          )}

          {showForm && (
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
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <ServerIcon size={16} /> {server.name} <StatusBadge status={server.status} />
                        </div>
                        <div style={{ fontSize: 13, color: '#6b7280', marginTop: 2 }}>
                          {server.sshUsername}@{server.sshHost}:{server.sshPort} · {server.baseDomain} ·
                          {' '}Asterisk {server.asteriskVersion || `target ${server.targetVersion}`} ·
                          {snap?.osVersion ? ` ${snap.osVersion} ·` : ''}
                          {snap?.kernelVersion ? ` ${snap.kernelVersion} ·` : ''}
                          {' '}{server.tenantCount ?? 0}/{server.maxTenants} tenants
                        </div>
                        {renderChecks(server)}
                        {renderProvision(server)}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => handleHealth(server.id)} disabled={busyId === server.id || isProvisioning}>
                          <RefreshCw size={14} /> Check Health
                        </button>
                        <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => handleProvision(server.id)} disabled={busyId === server.id || isProvisioning}>
                          <Rocket size={14} /> {isProvisioning ? 'Provisioning…' : 'Provision'}
                        </button>
                        <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#b91c1c' }} onClick={() => setConfirmDelete(server.id)} disabled={busyId === server.id || isProvisioning}>
                          <Trash size={14} /> Delete
                        </button>
                      </div>
                    </div>

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerTlsCard server={server} />
                    )}

                    {server.status !== 'new' && server.status !== 'provisioning' && (
                      <ServerFirewallCard server={server} />
                    )}

                    {confirmDelete === server.id && (
                      <div style={{ borderTop: '1px solid #fecaca', paddingTop: 8 }}>
                        <span style={{ marginRight: 8 }}>Remove this server? Servers with active tenants cannot be deleted.</span>
                        <button className="primary-btn" style={{ background: '#b91c1c' }} onClick={() => handleDelete(server.id)} disabled={busyId === server.id}>
                          Confirm delete
                        </button>
                        <button className="ghost-btn" style={{ marginLeft: 8 }} onClick={() => setConfirmDelete(null)}>Cancel</button>
                      </div>
                    )}
                  </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <style jsx>{`
        .settings-container { width: 100%; padding: 18px 32px 32px; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; line-height: 1.5; }
        .header-actions { display: flex; gap: 12px; flex-wrap: wrap; }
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
        .info-card { padding: 16px; background-color: #ffffff; border-radius: 8px; border: 1px solid #e9e9e7; }
        .tls-card { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .tls-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .tls-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .tls-status { font-size: 12px; }
        .tls-status.ok { color: #15803d; }
        .tls-status.err { color: #b91c1c; }
        .tls-status.none { color: #9ca3af; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 12px; cursor: pointer; padding: 0; }
        .link-btn:hover { text-decoration: underline; }
        .tls-body { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; max-width: 560px; }
        .dns-hint { background: #fbfbfa; border: 1px solid #ececea; border-radius: 6px; padding: 10px 12px; }
        .dns-hint-label { font-size: 12px; color: #787774; display: block; margin-bottom: 8px; }
        .dns-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .dns-arrow { color: #b4b2ad; font-size: 13px; }
        .dns-type { font-size: 12px; font-weight: 600; color: #37352f; background: #efeeec; border-radius: 4px; padding: 2px 8px; }
        .dns-note { display: block; margin-top: 8px; font-size: 11px; color: #a1a09c; }
        .copy-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #e1e0dd; background: #fff; border-radius: 5px; padding: 3px 8px; cursor: pointer; }
        .copy-chip:hover { background: #fcfcfb; }
        .copy-chip code { font-family: monospace; font-size: 12px; color: #37352f; }
        .tls-actions { display: flex; gap: 8px; flex-wrap: wrap; }
        .tls-actions .primary-btn { padding: 8px 16px; font-size: 13px; }
        .dns-result { font-size: 12px; display: inline-flex; align-items: center; gap: 6px; border-radius: 6px; padding: 8px 10px; }
        .dns-result.ok { color: #15803d; background: #dcfce7; }
        .dns-result.bad { color: #b45309; background: #fef3c7; }
        .tls-error { font-size: 11px; color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 8px 10px; white-space: pre-wrap; margin: 0; font-family: monospace; }
        :global(.spin) { animation: wc-spin 1s linear infinite; }
        @keyframes wc-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </DashboardLayout>
  )
}
