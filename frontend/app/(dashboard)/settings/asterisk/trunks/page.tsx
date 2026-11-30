'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskTrunks,
  useAsteriskTrunkStatuses,
  useCreateAsteriskTrunk,
  useUpdateAsteriskTrunk,
  useDeleteAsteriskTrunk,
  useRevealAsteriskTrunkSecret,
} from '@/hooks/use-asterisk-trunks'
import type { AsteriskTrunk, AsteriskTrunkInput, AsteriskTrunkAuthMode, AsteriskTrunkStatus } from '@/lib/asterisk'
import { ArrowLeft, Plus, Trash, Network, Eye, Copy, Pencil, Power } from 'lucide-react'

function PresenceDot({ state }: { state?: AsteriskTrunkStatus }) {
  const online = state?.online
  const color = online ? '#16a34a' : '#d1d5db'
  // For register trunks surface the real registration state (Registered / Rejected / …);
  // for IP trunks fall back to qualify reachability — matching FreePBX's Asterisk Info.
  let label: string
  if (state === undefined) label = 'Unknown'
  else if (state.registration) label = state.registration
  else label = online ? 'Reachable' : 'Unreachable'
  const title = state?.rttMs != null ? `${label} · ${state.rttMs} ms` : label
  return (
    <span title={title} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 500, color: online ? '#16a34a' : '#9ca3af' }}>
      <span style={{ width: 8, height: 8, borderRadius: 9999, background: color, display: 'inline-block' }} />
      {label}
    </span>
  )
}

type TrunkForm = {
  name: string
  sipServer: string
  sipServerPort: string
  authMode: AsteriskTrunkAuthMode
  authUsername: string
  authPassword: string
  register: 'none' | 'send'
  transport: '' | 'udp' | 'tcp' | 'tls'
  fromDomain: string
  matchHosts: string
  codecs: string
  expiration: string
}

const emptyForm: TrunkForm = {
  name: '',
  sipServer: '',
  sipServerPort: '5060',
  authMode: 'ip',
  authUsername: '',
  authPassword: '',
  register: 'none',
  transport: '',
  fromDomain: '',
  matchHosts: '',
  codecs: '',
  expiration: '300',
}

export default function AsteriskTrunksPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const superAdmin = isSuperAdmin(currentUser)
  const canView = superAdmin || hasPermission(myPermissions, 'asterisk_integration.view')
  const canEdit = superAdmin || hasPermission(myPermissions, 'asterisk_integration.edit')

  const { data, isLoading, error } = useAsteriskTrunks({ enabled: canView })
  const { data: statuses } = useAsteriskTrunkStatuses({ enabled: canView })
  const createMutation = useCreateAsteriskTrunk()
  const updateMutation = useUpdateAsteriskTrunk()
  const deleteMutation = useDeleteAsteriskTrunk()
  const revealMutation = useRevealAsteriskTrunkSecret()

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<TrunkForm>(emptyForm)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [secrets, setSecrets] = useState<Record<string, string>>({})

  if (status === 'loading' || isUserLoading) return <DashboardLayout><div /></DashboardLayout>
  if (status === 'unauthenticated') redirect('/login')
  if (!canView) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const set = (k: keyof TrunkForm, v: string) => setForm((prev) => ({ ...prev, [k]: v }))
  const notConnected =
    (error as { response?: { status?: number } } | null)?.response?.status === 400

  const openCreate = () => { setEditingId(null); setForm(emptyForm); setShowForm(true) }
  const openEdit = (t: AsteriskTrunk) => {
    setEditingId(t.id)
    setForm({
      name: t.name,
      sipServer: t.sipServer,
      sipServerPort: String(t.sipServerPort),
      authMode: t.authMode,
      authUsername: t.authUsername,
      authPassword: '',
      register: t.register,
      transport: (t.transport as TrunkForm['transport']) || '',
      fromDomain: t.fromDomain,
      matchHosts: t.matchHosts,
      codecs: t.codecs,
      expiration: String(t.expiration),
    })
    setShowForm(true)
  }

  const buildPayload = (): AsteriskTrunkInput => {
    const p: AsteriskTrunkInput = {
      name: form.name.trim(),
      sipServer: form.sipServer.trim(),
      sipServerPort: Number(form.sipServerPort) || 5060,
      authMode: form.authMode,
      transport: form.transport,
      fromDomain: form.fromDomain.trim(),
      codecs: form.codecs.trim(),
      expiration: Number(form.expiration) || 300,
    }
    if (form.authMode === 'userpass') {
      p.authUsername = form.authUsername.trim()
      p.register = form.register
      if (form.authPassword) p.authPassword = form.authPassword
    } else {
      p.matchHosts = form.matchHosts.trim()
    }
    return p
  }

  const handleSubmit = async () => {
    setMessage(null)
    if (!form.name.trim()) { setMessage({ text: 'Trunk name is required.', type: 'error' }); return }
    if (!form.sipServer.trim()) { setMessage({ text: 'SIP server is required.', type: 'error' }); return }
    if (form.authMode === 'userpass' && !form.authUsername.trim()) {
      setMessage({ text: 'Auth username is required for a credentials trunk.', type: 'error' }); return
    }
    if (editingId === null && form.authMode === 'userpass' && form.register === 'send' && !form.authPassword) {
      setMessage({ text: 'A secret is required to register a credentials trunk.', type: 'error' }); return
    }
    try {
      if (editingId) {
        const res = await updateMutation.mutateAsync({ id: editingId, input: buildPayload() })
        setMessage({ text: res.warning || `Trunk ${form.name} updated and applied.`, type: res.warning ? 'info' : 'success' })
      } else {
        const res = await createMutation.mutateAsync(buildPayload())
        setMessage({ text: res.warning || `Trunk ${form.name} created and applied to Asterisk.`, type: res.warning ? 'info' : 'success' })
      }
      setShowForm(false); setEditingId(null); setForm(emptyForm)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to save trunk.', type: 'error' })
    }
  }

  const copyText = async (text: string, label: string) => {
    try { await navigator.clipboard.writeText(text); setMessage({ text: `${label} copied.`, type: 'success' }) }
    catch { setMessage({ text: 'Copy failed — select and copy manually.', type: 'error' }) }
  }

  const handleReveal = async (id: string) => {
    setBusyId(id); setMessage(null)
    try {
      const res = await revealMutation.mutateAsync(id)
      setSecrets((prev) => ({ ...prev, [id]: res.authPassword || '(no secret — IP auth)' }))
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to reveal secret.', type: 'error' })
    } finally { setBusyId(null) }
  }

  const handleDelete = async (id: string) => {
    setBusyId(id)
    try {
      await deleteMutation.mutateAsync(id)
      setConfirmDelete(null)
      setMessage({ text: 'Trunk removed.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to remove trunk.', type: 'error' })
    } finally { setBusyId(null) }
  }

  const handleToggleDisabled = async (t: AsteriskTrunk) => {
    const next = !t.disabled
    setBusyId(t.id); setMessage(null)
    try {
      await updateMutation.mutateAsync({ id: t.id, input: { disabled: next } })
      setMessage({
        text: next
          ? `Trunk ${t.name} disabled — Asterisk will stop registering it.`
          : `Trunk ${t.name} enabled and applied to Asterisk.`,
        type: 'success',
      })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to update trunk.', type: 'error' })
    } finally { setBusyId(null) }
  }

  const trunks = data?.trunks || []

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Trunks</h1>
            <p className="page-subtitle">
              {data?.tenant
                ? <>External SIP provider lines for tenant <code>{data.tenant.tenantIdTag}</code> ({data.tenant.domain}).</>
                : 'Manage external SIP provider trunks for this account\u2019s Asterisk tenant.'}
            </p>
          </div>
          <div className="header-actions" style={{ display: 'flex', gap: 8 }}>
            <Link href="/settings/asterisk/extensions" className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ArrowLeft size={16} /> Extensions
            </Link>
            {canEdit && data?.tenant && (
              <button className="primary-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={openCreate}>
                <Plus size={16} /> Add Trunk
              </button>
            )}
          </div>
        </div>

        <div className="settings-content">
          {message && <div className={`settings-message ${message.type}`}>{message.text}</div>}
          {notConnected && (
            <div className="settings-message info">
              This account is not connected to an Asterisk tenant. Connect it from the{' '}
              <Link href="/settings/asterisk">Asterisk Integration</Link> page first.
            </div>
          )}

          {showForm && data?.tenant && (
            <div className="settings-section">
              <h2 className="section-title">{editingId ? 'Edit Trunk' : 'Add Trunk'}</h2>
              <div className="settings-grid" style={{ gap: 16 }}>
                <div>
                  <label className="setting-label">Trunk Name</label>
                  <input className="text-input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. sip.us" disabled={!!editingId} />
                </div>
                <div>
                  <label className="setting-label">SIP Server (host)</label>
                  <input className="text-input" value={form.sipServer} onChange={(e) => set('sipServer', e.target.value)} placeholder="gw4.sip.us" />
                </div>
                <div>
                  <label className="setting-label">SIP Server Port</label>
                  <input className="text-input" value={form.sipServerPort} onChange={(e) => set('sipServerPort', e.target.value)} placeholder="5060" inputMode="numeric" />
                </div>
                <div>
                  <label className="setting-label">Authentication</label>
                  <select className="text-input" value={form.authMode} onChange={(e) => set('authMode', e.target.value)}>
                    <option value="ip">IP based (no auth)</option>
                    <option value="userpass">Username / password</option>
                  </select>
                </div>
                <div>
                  <label className="setting-label">Transport</label>
                  <select className="text-input" value={form.transport} onChange={(e) => set('transport', e.target.value)}>
                    <option value="">UDP (default)</option>
                    <option value="udp">UDP</option>
                    <option value="tcp">TCP</option>
                    <option value="tls">TLS</option>
                  </select>
                </div>
                <div>
                  <label className="setting-label">From Domain (optional)</label>
                  <input className="text-input" value={form.fromDomain} onChange={(e) => set('fromDomain', e.target.value)} placeholder="gw4.sip.us" />
                </div>

                {form.authMode === 'userpass' ? (
                  <>
                    <div>
                      <label className="setting-label">Auth Username</label>
                      <input className="text-input" value={form.authUsername} onChange={(e) => set('authUsername', e.target.value)} placeholder="provider username" />
                    </div>
                    <div>
                      <label className="setting-label">Secret {editingId ? '(leave blank to keep)' : ''}</label>
                      <input className="text-input" type="password" value={form.authPassword} onChange={(e) => set('authPassword', e.target.value)} placeholder="provider password" />
                    </div>
                    <div>
                      <label className="setting-label">Registration</label>
                      <select className="text-input" value={form.register} onChange={(e) => set('register', e.target.value)}>
                        <option value="none">None</option>
                        <option value="send">Send (register to provider)</option>
                      </select>
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="setting-label">Match Hosts (optional)</label>
                    <input className="text-input" value={form.matchHosts} onChange={(e) => set('matchHosts', e.target.value)} placeholder="defaults to SIP server" />
                  </div>
                )}

                <div>
                  <label className="setting-label">Codecs (optional)</label>
                  <input className="text-input" value={form.codecs} onChange={(e) => set('codecs', e.target.value)} placeholder="ulaw,alaw,gsm,g726,g722" />
                </div>
                <div>
                  <label className="setting-label">Registration Expiry (s)</label>
                  <input className="text-input" value={form.expiration} onChange={(e) => set('expiration', e.target.value)} placeholder="300" inputMode="numeric" />
                </div>
              </div>
              <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <button className="primary-btn" onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
                  {createMutation.isPending || updateMutation.isPending ? 'Saving\u2026' : (editingId ? 'Save Trunk' : 'Create Trunk')}
                </button>
                <button className="ghost-btn" onClick={() => { setShowForm(false); setEditingId(null); setForm(emptyForm) }}>Cancel</button>
              </div>
              <p className="page-subtitle" style={{ marginTop: 12 }}>
                Sensible PJSIP defaults (direct_media=no, rtp_symmetric, codecs, qualify) are applied automatically — mirroring FreePBX. The PJSIP object name is <code>{data.tenant.tenantIdTag}-&lt;name&gt;</code>.
              </p>
            </div>
          )}

          <div className="settings-section">
            <h2 className="section-title">Trunks</h2>
            {isLoading ? (
              <p className="page-subtitle">Loading trunks\u2026</p>
            ) : trunks.length === 0 ? (
              <p className="page-subtitle">No trunks yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {trunks.map((t) => (
                  <div key={t.id} className="info-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <Network size={15} />
                          {t.name}
                          {t.disabled ? <span style={{ fontSize: 11, color: '#6b7280', border: '1px solid #e5e7eb', borderRadius: 4, padding: '1px 6px' }}>Disabled</span> : null}
                          <span style={{ fontSize: 11, color: '#4f46e5', border: '1px solid #c7d2fe', borderRadius: 4, padding: '1px 6px' }}>
                            {t.authMode === 'userpass' ? (t.register === 'send' ? 'register' : 'userpass') : 'IP'}
                          </span>
                          <PresenceDot state={statuses?.[t.id]} />
                        </div>
                        <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2, fontFamily: 'monospace' }}>
                          {t.sipServer}:{t.sipServerPort} · {t.transport || 'udp'} · codecs {t.codecs}
                        </div>
                      </div>
                      {canEdit && (
                        confirmDelete === t.id ? (
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <span style={{ fontSize: 13 }}>Delete {t.name}?</span>
                            <button className="primary-btn" style={{ background: '#b91c1c', padding: '6px 12px' }} onClick={() => handleDelete(t.id)} disabled={busyId === t.id}>Confirm</button>
                            <button className="ghost-btn" onClick={() => setConfirmDelete(null)}>Cancel</button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              className="ghost-btn"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: t.disabled ? '#16a34a' : '#b45309' }}
                              onClick={() => handleToggleDisabled(t)}
                              disabled={busyId === t.id}
                              title={t.disabled ? 'Enable this trunk (Asterisk will register it)' : 'Disable this trunk (Asterisk stops registering it)'}
                            >
                              <Power size={14} /> {busyId === t.id ? 'Working\u2026' : (t.disabled ? 'Enable' : 'Disable')}
                            </button>
                            <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => openEdit(t)} disabled={busyId === t.id}>
                              <Pencil size={14} /> Edit
                            </button>
                            <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#b91c1c' }} onClick={() => setConfirmDelete(t.id)} disabled={busyId === t.id}>
                              <Trash size={14} /> Delete
                            </button>
                          </div>
                        )
                      )}
                    </div>

                    {canEdit && t.authMode === 'userpass' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid #f0efed', paddingTop: 10 }}>
                        <span style={{ fontSize: 12, color: '#6b7280' }}>user <code>{t.authUsername || '—'}</code></span>
                        {secrets[t.id] ? (
                          <>
                            <code style={{ background: 'rgba(0,0,0,0.06)', padding: '3px 8px', borderRadius: 4, fontSize: 12 }}>{secrets[t.id]}</code>
                            <button className="ghost-btn" style={{ padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => copyText(secrets[t.id], 'Trunk secret')}>
                              <Copy size={12} /> Copy
                            </button>
                          </>
                        ) : (
                          <button className="ghost-btn" style={{ padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => handleReveal(t.id)} disabled={busyId === t.id}>
                            <Eye size={12} /> Reveal secret
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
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
        .page-subtitle code, .settings-message code { background: rgba(0,0,0,0.06); padding: 1px 5px; border-radius: 3px; font-family: monospace; font-size: 12px; }
        .header-actions { display: flex; gap: 12px; flex-wrap: wrap; }
        .settings-message { padding: 12px 16px; border-radius: 8px; font-size: 14px; margin-bottom: 24px; border: 1px solid; }
        .settings-message.success { background: #d4edda; border-color: #c3e6cb; color: #155724; }
        .settings-message.error { background: #f8d7da; border-color: #f5c6cb; color: #721c24; }
        .settings-message.info { background: #d1ecf1; border-color: #bee5eb; color: #0c5460; }
        .settings-section { background: #ffffff; border: 1px solid #e9e9e7; border-radius: 6px; padding: 24px; margin-bottom: 24px; }
        .section-title { font-size: 15px; font-weight: 600; color: #2f2f2f; margin-bottom: 16px; }
        .settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-top: 12px; }
        .setting-label { display: block; font-size: 11px; font-weight: 600; color: #787774; margin-bottom: 6px; letter-spacing: 0.4px; text-transform: uppercase; }
        .text-input { width: 100%; padding: 10px 12px; border: 1px solid #e1e0dd; border-radius: 6px; font-size: 14px; font-family: inherit; }
        .text-input:focus { outline: none; border-color: #a1a09c; box-shadow: 0 0 0 1px #d6d5d2; }
        .primary-btn { background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 6px; padding: 12px 20px; font-size: 14px; cursor: pointer; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn { padding: 8px 14px; border: 1px solid #d7d5d1; background: #fff; border-radius: 6px; font-size: 13px; color: #37352f; cursor: pointer; text-align: center; text-decoration: none; }
        .ghost-btn:hover { background: #fcfcfb; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .info-card { padding: 14px 16px; background-color: #ffffff; border-radius: 8px; border: 1px solid #e9e9e7; }
      `}</style>
    </DashboardLayout>
  )
}
