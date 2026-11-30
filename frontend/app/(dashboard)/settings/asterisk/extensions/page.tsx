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
  useAsteriskExtensions,
  useCreateAsteriskExtension,
  useDeleteAsteriskExtension,
  useAsteriskExtensionStatuses,
  useEnableAsteriskWebphone,
  useDisableAsteriskWebphone,
  useAddAsteriskDevice,
  useRemoveAsteriskDevice,
  useRevealAsteriskDeviceSecret,
  useRegenerateAsteriskDeviceSecret,
  launchAsteriskWebphone,
} from '@/hooks/use-asterisk-extensions'
import { useAdminScope } from '@/hooks/use-admin-scope'
import type { AsteriskExtensionInput, AsteriskTransport } from '@/lib/asterisk'
import { ArrowLeft, Plus, Trash, Phone, Globe, Eye, Copy, RefreshCw, Monitor, Network } from 'lucide-react'

/** Small live registration indicator. undefined = unknown (gray), true = online (green). */
function PresenceDot({ state }: { state?: { online: boolean; rttMs: number | null } }) {
  const online = state?.online
  const color = online ? '#16a34a' : '#d1d5db'
  const label = online === undefined ? 'Unknown' : online ? 'Online' : 'Offline'
  return (
    <span
      title={online && state?.rttMs ? `${label} · ${state.rttMs}ms` : label}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 500, color: online ? '#16a34a' : '#9ca3af' }}
    >
      <span style={{ width: 8, height: 8, borderRadius: 9999, background: color, display: 'inline-block' }} />
      {label}
    </span>
  )
}

const emptyForm: AsteriskExtensionInput = {
  extension: '',
  displayName: '',
  email: '',
  webrtc: true,
  transport: '',
  outboundCid: '',
  voicemailEnabled: false,
  voicemailPin: '',
}

export default function AsteriskExtensionsPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const superAdmin = isSuperAdmin(currentUser)
  const canView = superAdmin || hasPermission(myPermissions, 'asterisk_integration.view')
  const canEdit = superAdmin || hasPermission(myPermissions, 'asterisk_integration.edit')

  const { data, isLoading, error } = useAsteriskExtensions({ enabled: canView })
  const { data: statuses } = useAsteriskExtensionStatuses({ enabled: canView })
  const createMutation = useCreateAsteriskExtension()
  const deleteMutation = useDeleteAsteriskExtension()
  const revealMutation = useRevealAsteriskDeviceSecret()
  const regenMutation = useRegenerateAsteriskDeviceSecret()
  const addDeviceMutation = useAddAsteriskDevice()
  const removeDeviceMutation = useRemoveAsteriskDevice()
  const enableWebphoneMutation = useEnableAsteriskWebphone()
  const disableWebphoneMutation = useDisableAsteriskWebphone()
  const scope = useAdminScope()

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<AsteriskExtensionInput>(emptyForm)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  // Revealed secrets + add-device form state are keyed by device id / extension id.
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [addDeviceFor, setAddDeviceFor] = useState<string | null>(null)
  const [deviceForm, setDeviceForm] = useState<{ label: string; transport: AsteriskTransport }>({ label: '', transport: '' })

  if (status === 'loading' || isUserLoading) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!canView) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const set = (k: keyof AsteriskExtensionInput, v: string | boolean) => setForm((prev) => ({ ...prev, [k]: v }))

  const notConnected =
    (error as { response?: { status?: number; data?: { message?: string } } } | null)?.response?.status === 400

  const handleCreate = async () => {
    setMessage(null)
    if (!/^\d{3,6}$/.test(form.extension)) {
      setMessage({ text: 'Extension must be 3 to 6 digits.', type: 'error' })
      return
    }
    if (form.voicemailEnabled && !/^\d{3,10}$/.test(form.voicemailPin || '')) {
      setMessage({ text: 'Voicemail PIN must be 3 to 10 digits.', type: 'error' })
      return
    }
    try {
      const res = await createMutation.mutateAsync(form)
      setForm(emptyForm)
      setShowForm(false)
      setMessage({
        text: res.warning || `Extension ${form.extension} created and applied to Asterisk.`,
        type: res.warning ? 'info' : 'success',
      })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to create extension.', type: 'error' })
    }
  }

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setMessage({ text: `${label} copied to clipboard.`, type: 'success' })
    } catch {
      setMessage({ text: 'Copy failed — select and copy manually.', type: 'error' })
    }
  }

  const handleReveal = async (extId: string, deviceId: string) => {
    setBusyId(deviceId)
    setMessage(null)
    try {
      const res = await revealMutation.mutateAsync({ extId, deviceId })
      setSecrets((prev) => ({ ...prev, [deviceId]: res.sipSecret }))
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to reveal secret.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleRegenerate = async (extId: string, deviceId: string) => {
    setBusyId(deviceId)
    setMessage(null)
    try {
      const res = await regenMutation.mutateAsync({ extId, deviceId })
      setSecrets((prev) => ({ ...prev, [deviceId]: res.data.sipSecret }))
      setMessage({
        text: res.warning || 'New SIP secret generated and applied. Update the phone with the new password.',
        type: res.warning ? 'info' : 'success',
      })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to regenerate secret.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleAddDevice = async (extId: string) => {
    setBusyId(extId)
    setMessage(null)
    try {
      const res = await addDeviceMutation.mutateAsync({ extId, input: { label: deviceForm.label, transport: deviceForm.transport } })
      setAddDeviceFor(null)
      setDeviceForm({ label: '', transport: '' })
      setMessage({
        text: res.warning || `Device ${res.data.sipUsername} added. Reveal its password to register the phone.`,
        type: res.warning ? 'info' : 'success',
      })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to add device.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleRemoveDevice = async (extId: string, deviceId: string) => {
    setBusyId(deviceId)
    setMessage(null)
    try {
      await removeDeviceMutation.mutateAsync({ extId, deviceId })
      setMessage({ text: 'Device removed.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to remove device.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleEnableWebphone = async (id: string) => {
    setBusyId(id)
    setMessage(null)
    try {
      await enableWebphoneMutation.mutateAsync(id)
      setMessage({ text: 'Webphone enabled. Click Launch to open the browser phone.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to enable webphone.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleDisableWebphone = async (id: string) => {
    setBusyId(id)
    setMessage(null)
    try {
      await disableWebphoneMutation.mutateAsync(id)
      setMessage({ text: 'Webphone disabled.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to disable webphone.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (id: string) => {
    setBusyId(id)
    try {
      await deleteMutation.mutateAsync(id)
      setConfirmDelete(null)
      setMessage({ text: 'Extension removed.', type: 'success' })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setMessage({ text: err.response?.data?.message || 'Failed to remove extension.', type: 'error' })
    } finally {
      setBusyId(null)
    }
  }

  const extensions = data?.extensions || []

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Extensions</h1>
            <p className="page-subtitle">
              {data?.tenant
                ? <>Manage SIP/WebRTC extensions for tenant <code>{data.tenant.tenantIdTag}</code> ({data.tenant.domain}).</>
                : 'Manage SIP/WebRTC extensions for this account\u2019s Asterisk tenant.'}
            </p>
          </div>
          <div className="header-actions" style={{ display: 'flex', gap: 8 }}>
            <Link href="/settings/asterisk" className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ArrowLeft size={16} /> Back
            </Link>
            <Link href="/settings/asterisk/trunks" className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Network size={16} /> Trunks
            </Link>
            {canEdit && data?.tenant && (
              <button className="primary-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => setShowForm((v) => !v)}>
                <Plus size={16} /> Add Extension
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
              <h2 className="section-title">Add Extension</h2>
              <div className="settings-grid" style={{ gap: 16 }}>
                <div>
                  <label className="setting-label">Extension Number</label>
                  <input className="text-input" value={form.extension} onChange={(e) => set('extension', e.target.value)} placeholder="1000" />
                </div>
                <div>
                  <label className="setting-label">Display Name</label>
                  <input className="text-input" value={form.displayName} onChange={(e) => set('displayName', e.target.value)} placeholder="Front Desk" />
                </div>
                <div>
                  <label className="setting-label">Email (optional)</label>
                  <input className="text-input" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="user@company.com" />
                </div>
                <div>
                  <label className="setting-label">Outbound CID (optional)</label>
                  <input className="text-input" value={form.outboundCid || ''} onChange={(e) => set('outboundCid', e.target.value)} placeholder="e.g. 14155551234" />
                </div>
                <div>
                  <label className="setting-label">Type</label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, marginTop: 8 }}>
                    <input type="checkbox" checked={!!form.webrtc} onChange={(e) => set('webrtc', e.target.checked)} />
                    WebRTC (browser phone)
                  </label>
                </div>
                <div>
                  <label className="setting-label">Transport</label>
                  <select
                    className="text-input"
                    value={form.webrtc ? 'wss' : (form.transport || '')}
                    disabled={!!form.webrtc}
                    onChange={(e) => set('transport', e.target.value)}
                  >
                    {form.webrtc ? (
                      <option value="wss">WSS (WebRTC)</option>
                    ) : (
                      <>
                        <option value="">Auto (honor device)</option>
                        <option value="udp">UDP · port {data.tenant.connection?.transports.udp ?? 5060}</option>
                        <option value="tcp">TCP · port {data.tenant.connection?.transports.tcp ?? 5060}</option>
                        <option value="tls">TLS · port {data.tenant.connection?.transports.tls ?? 5061}</option>
                      </>
                    )}
                  </select>
                  <p className="page-subtitle" style={{ marginTop: 6, fontSize: 11 }}>
                    {form.webrtc
                      ? 'Browser phones always use WSS.'
                      : 'TCP/TLS keep a persistent, NAT-friendly connection (direct contact, no push proxy).'}
                  </p>
                </div>
                <div>
                  <label className="setting-label">Voicemail</label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, marginTop: 8 }}>
                    <input type="checkbox" checked={!!form.voicemailEnabled} onChange={(e) => set('voicemailEnabled', e.target.checked)} />
                    Enable voicemail
                  </label>
                </div>
                {form.voicemailEnabled && (
                  <div>
                    <label className="setting-label">Voicemail PIN</label>
                    <input className="text-input" value={form.voicemailPin || ''} onChange={(e) => set('voicemailPin', e.target.value)} placeholder="Numeric PIN (e.g. 1234)" inputMode="numeric" />
                  </div>
                )}
              </div>
              <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <button className="primary-btn" onClick={handleCreate} disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Creating\u2026' : 'Create Extension'}
                </button>
                <button className="ghost-btn" onClick={() => { setShowForm(false); setForm(emptyForm) }}>Cancel</button>
              </div>
              <p className="page-subtitle" style={{ marginTop: 12 }}>
                A strong SIP secret is generated automatically. The registration username is{' '}
                <code>{data.tenant.tenantIdTag}-&lt;extension&gt;</code>.
              </p>
            </div>
          )}

          <div className="settings-section">
            <h2 className="section-title">Extensions</h2>
            {isLoading ? (
              <p className="page-subtitle">Loading extensions\u2026</p>
            ) : extensions.length === 0 ? (
              <p className="page-subtitle">No extensions yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {extensions.map((ext) => (
                  <div key={ext.id} className="info-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          {ext.device?.webrtc ? <Globe size={15} /> : <Phone size={15} />}
                          {ext.extension}
                          {ext.displayName ? <span style={{ color: '#6b7280', fontWeight: 400 }}>· {ext.displayName}</span> : null}
                          {ext.voicemailEnabled ? <span style={{ fontSize: 11, color: '#4f46e5', border: '1px solid #c7d2fe', borderRadius: 4, padding: '1px 6px' }}>VM</span> : null}
                          {(() => {
                            // Extension is "online" if ANY of its devices (desk/webphone) is registered.
                            const devs = ext.devices?.length ? ext.devices : (ext.device ? [ext.device] : [])
                            const states = devs.map((d) => statuses?.[d.sipUsername]).filter(Boolean) as { online: boolean; rttMs: number | null }[]
                            const agg = states.length
                              ? { online: states.some((s) => s.online), rttMs: states.find((s) => s.online)?.rttMs ?? null }
                              : undefined
                            return <PresenceDot state={agg} />
                          })()}
                        </div>
                        <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                          {ext.devices.length} device{ext.devices.length === 1 ? '' : 's'} · codecs {ext.device?.codecs}
                        </div>
                      </div>
                      {canEdit && (
                        confirmDelete === ext.id ? (
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <span style={{ fontSize: 13 }}>Delete {ext.extension}?</span>
                            <button className="primary-btn" style={{ background: '#b91c1c', padding: '6px 12px' }} onClick={() => handleDelete(ext.id)} disabled={busyId === ext.id}>Confirm</button>
                            <button className="ghost-btn" onClick={() => setConfirmDelete(null)}>Cancel</button>
                          </div>
                        ) : (
                          <button className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#b91c1c' }} onClick={() => setConfirmDelete(ext.id)} disabled={busyId === ext.id}>
                            <Trash size={14} /> Delete
                          </button>
                        )
                      )}
                    </div>

                    {/* Devices (VitalPBX model): each phone is its own device with its own
                        credentials. Dialing the extension rings all ring-enabled devices. */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #f0efed', paddingTop: 10 }}>
                      {ext.devices.map((d) => {
                        const isWebphone = d.sipUsername.endsWith('-wp')
                        const isPrimary = !!ext.device && d.sipUsername === ext.device.sipUsername
                        const st = statuses?.[d.sipUsername]
                        return (
                          <div key={d.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              {d.webrtc ? <Globe size={13} color="#787774" /> : <Phone size={13} color="#787774" />}
                              <code style={{ fontSize: 12 }}>{d.sipUsername}</code>
                              <span style={{ fontSize: 11, color: '#9ca3af' }}>
                                {isPrimary ? 'primary' : isWebphone ? 'webphone' : 'device'} · {d.webrtc ? 'wss' : (d.transport || 'auto')}
                              </span>
                              {d.label && !isPrimary && !isWebphone ? <span style={{ fontSize: 11, color: '#6b7280' }}>· {d.label}</span> : null}
                              <PresenceDot state={st} />
                            </div>
                            {canEdit && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                {secrets[d.id] ? (
                                  <>
                                    <code style={{ background: 'rgba(0,0,0,0.06)', padding: '3px 8px', borderRadius: 4, fontSize: 12 }}>{secrets[d.id]}</code>
                                    <button className="ghost-btn" style={{ padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => copyText(secrets[d.id], 'SIP password')}>
                                      <Copy size={12} /> Copy
                                    </button>
                                  </>
                                ) : (
                                  <button className="ghost-btn" style={{ padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => handleReveal(ext.id, d.id)} disabled={busyId === d.id}>
                                    <Eye size={12} /> Reveal
                                  </button>
                                )}
                                <button className="ghost-btn" style={{ padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => handleRegenerate(ext.id, d.id)} disabled={busyId === d.id}>
                                  <RefreshCw size={12} /> Regenerate
                                </button>
                                {!isPrimary && !isWebphone && (
                                  <button className="ghost-btn" style={{ padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 5, color: '#b91c1c' }} onClick={() => handleRemoveDevice(ext.id, d.id)} disabled={busyId === d.id}>
                                    <Trash size={12} /> Remove
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>

                    {canEdit && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid #f0efed', paddingTop: 10 }}>
                        <button className="ghost-btn" style={{ padding: '6px 10px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => { setAddDeviceFor(addDeviceFor === ext.id ? null : ext.id); setDeviceForm({ label: '', transport: '' }) }} disabled={busyId === ext.id}>
                          <Plus size={13} /> Add device
                        </button>

                        <span style={{ width: 1, height: 20, background: '#eceae6', margin: '0 2px' }} />

                        {ext.webphoneEnabled ? (
                          <>
                            <button className="primary-btn" style={{ padding: '6px 12px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => launchAsteriskWebphone(ext.id, scope)}>
                              <Monitor size={13} /> Launch webphone
                            </button>
                            <button className="ghost-btn" style={{ padding: '6px 10px' }} onClick={() => handleDisableWebphone(ext.id)} disabled={busyId === ext.id}>
                              Disable webphone
                            </button>
                          </>
                        ) : (
                          <button className="ghost-btn" style={{ padding: '6px 10px', display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => handleEnableWebphone(ext.id)} disabled={busyId === ext.id}>
                            <Monitor size={13} /> Enable webphone
                          </button>
                        )}
                      </div>
                    )}

                    {canEdit && addDeviceFor === ext.id && (
                      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #f0efed', paddingTop: 10 }}>
                        <div style={{ flex: '1 1 160px' }}>
                          <label className="setting-label">Device label</label>
                          <input className="text-input" value={deviceForm.label} onChange={(e) => setDeviceForm((p) => ({ ...p, label: e.target.value }))} placeholder="e.g. Bria mobile" />
                        </div>
                        <div style={{ flex: '0 0 170px' }}>
                          <label className="setting-label">Transport</label>
                          <select className="text-input" value={deviceForm.transport} onChange={(e) => setDeviceForm((p) => ({ ...p, transport: e.target.value as AsteriskTransport }))}>
                            <option value="">Auto (honor device)</option>
                            <option value="udp">UDP · {data?.tenant?.connection?.transports.udp ?? 5060}</option>
                            <option value="tcp">TCP · {data?.tenant?.connection?.transports.tcp ?? 5060}</option>
                            <option value="tls">TLS · {data?.tenant?.connection?.transports.tls ?? 5061}</option>
                          </select>
                        </div>
                        <button className="primary-btn" style={{ padding: '10px 16px' }} onClick={() => handleAddDevice(ext.id)} disabled={busyId === ext.id}>
                          {busyId === ext.id ? 'Adding\u2026' : 'Create device'}
                        </button>
                        <button className="ghost-btn" style={{ padding: '10px 14px' }} onClick={() => { setAddDeviceFor(null); setDeviceForm({ label: '', transport: '' }) }}>Cancel</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {data?.tenant?.connection && (
            <div className="settings-section">
              <h2 className="section-title">Phone Registration</h2>
              <p className="page-subtitle" style={{ marginBottom: 16 }}>
                Use these with any extension&apos;s username (<code>{data.tenant.tenantIdTag}-&lt;ext&gt;</code>) and its SIP password
                (Reveal above). Dial <code>*43</code> for an echo test, <code>*97</code> to check voicemail.
              </p>
              <div className="settings-grid" style={{ gap: 16 }}>
                <div>
                  <label className="setting-label">SIP Domain</label>
                  <div className="conn-val">{data.tenant.connection.sipDomain}</div>
                </div>
                <div>
                  <label className="setting-label">Server Host</label>
                  <div className="conn-val">{data.tenant.connection.host}</div>
                </div>
                <div>
                  <label className="setting-label">WebRTC (WSS)</label>
                  <div className="conn-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {data.tenant.connection.wssUrl}
                    <button className="ghost-btn" style={{ padding: '3px 8px' }} onClick={() => copyText(data.tenant!.connection!.wssUrl, 'WSS URL')}>
                      <Copy size={12} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="setting-label">SIP Ports</label>
                  <div className="conn-val">UDP {data.tenant.connection.transports.udp} · TCP {data.tenant.connection.transports.tcp} · TLS {data.tenant.connection.transports.tls} · WSS {data.tenant.connection.transports.wss}</div>
                </div>
              </div>
            </div>
          )}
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
        .conn-val { font-family: monospace; font-size: 13px; color: #2f2f2f; word-break: break-all; }
      `}</style>
    </DashboardLayout>
  )
}
