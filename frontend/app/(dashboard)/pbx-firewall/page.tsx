'use client'

import { useState, useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  usePbxFirewall,
  useFirewallNetworks,
  useAddFirewallNetwork,
  useUpdateFirewallNetwork,
  useRemoveFirewallNetwork,
  useFirewallServices,
  useUpdateFirewallServices,
  useIntrusionDetection,
  useUpdateIntrusionDetection,
  useStopFail2ban,
  useRestartFail2ban,
  useUnbanIp,
  type FirewallNetwork,
  type FirewallService,
} from '@/hooks/use-pbx-monitor'
import { RefreshCw, Plus, PenSquare, Trash, Shield, ShieldCheck, Ban, Unlock } from 'lucide-react'

const ZONE_OPTIONS = [
  { value: 'trusted', label: 'Trusted (Excluded from Firewall)' },
  { value: 'internal', label: 'Local (Internal)' },
  { value: 'external', label: 'Internet (External)' },
  { value: 'other', label: 'Other' },
  { value: 'blacklist', label: 'Blacklist (Reject)' },
]

const zoneLabel = (zone: string) =>
  ZONE_OPTIONS.find((z) => z.value === zone)?.label || zone

export default function PbxFirewallPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'pbx_firewall.edit')
  const { selectedUserId } = useAdminUser()
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'pbx_firewall.view')
  const queryClient = useQueryClient()

  const { data, isLoading, error, isFetching } = usePbxFirewall()
  const { data: networks, isLoading: networksLoading } = useFirewallNetworks()
  const addMutation = useAddFirewallNetwork()
  const updateMutation = useUpdateFirewallNetwork()
  const removeMutation = useRemoveFirewallNetwork()

  const { data: fwServices, isLoading: fwServicesLoading } = useFirewallServices()
  const updateFwServicesMutation = useUpdateFirewallServices()

  const { data: ids, isLoading: idsLoading } = useIntrusionDetection()
  const updateIdsMutation = useUpdateIntrusionDetection()
  const stopMutation = useStopFail2ban()
  const restartMutation = useRestartFail2ban()
  const unbanMutation = useUnbanIp()

  const [svcZones, setSvcZones] = useState<Record<string, string[]>>({})
  const [svcEdited, setSvcEdited] = useState(false)

  const [showModal, setShowModal] = useState(false)
  const [editTarget, setEditTarget] = useState<FirewallNetwork | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FirewallNetwork | null>(null)
  const [form, setForm] = useState({ network: '', zone: 'trusted', description: '' })
  const [modalError, setModalError] = useState('')
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; msg: string } | null>(null)

  // IDS form state
  const [idsForm, setIdsForm] = useState({ bantime: '', maxretry: '', findtime: '', whitelist: '' })
  const [idsEdited, setIdsEdited] = useState(false)

  useEffect(() => {
    if (ids) {
      setIdsForm({ bantime: ids.bantime, maxretry: ids.maxretry, findtime: ids.findtime, whitelist: ids.whitelist })
      setIdsEdited(false)
    }
  }, [ids])

  useEffect(() => {
    if (fwServices) {
      const map: Record<string, string[]> = {}
      fwServices.forEach((s) => { map[s.id] = [...s.zones] })
      setSvcZones(map)
      setSvcEdited(false)
    }
  }, [fwServices])

  if (status === 'loading' || isUserLoading) {
    return (
      <DashboardLayout>
        <div className="ext-container"><div className="loading-state">Loading...</div></div>
      </DashboardLayout>
    )
  }

  if (!isAllowed && !isPermsLoading) {
    router.replace('/home')
    return null
  }

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ['pbx-firewall'] })
    queryClient.invalidateQueries({ queryKey: ['pbx-firewall-networks'] })
    queryClient.invalidateQueries({ queryKey: ['pbx-firewall-services'] })
    queryClient.invalidateQueries({ queryKey: ['pbx-intrusion-detection'] })
  }

  const flash = (type: 'success' | 'error', msg: string) => {
    setNotification({ type, msg })
    setTimeout(() => setNotification(null), 4000)
  }

  const openCreate = () => {
    setEditTarget(null)
    setForm({ network: '', zone: 'trusted', description: '' })
    setModalError('')
    setShowModal(true)
  }

  const openEdit = (n: FirewallNetwork) => {
    setEditTarget(n)
    setForm({ network: n.network, zone: n.zone, description: n.description })
    setModalError('')
    setShowModal(true)
  }

  const handleSave = async () => {
    setModalError('')
    const trimmedNet = form.network.trim()
    if (!trimmedNet) { setModalError('Network/Host is required.'); return }
    if (!form.zone) { setModalError('Zone is required.'); return }

    try {
      if (editTarget) {
        await updateMutation.mutateAsync({ network: editTarget.network, zone: form.zone, description: form.description.trim() })
        flash('success', `Updated ${editTarget.network}`)
      } else {
        await addMutation.mutateAsync({ network: trimmedNet, zone: form.zone, description: form.description.trim() })
        flash('success', `Added ${trimmedNet} to ${zoneLabel(form.zone)}`)
      }
      setShowModal(false)
    } catch (err: any) {
      setModalError(err?.response?.data?.error || err?.message || 'Operation failed')
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await removeMutation.mutateAsync(deleteTarget.network)
      flash('success', `Removed ${deleteTarget.network}`)
      setDeleteTarget(null)
    } catch (err: any) {
      flash('error', err?.response?.data?.error || err?.message || 'Failed to remove')
      setDeleteTarget(null)
    }
  }

  const handleIdsSave = async () => {
    try {
      await updateIdsMutation.mutateAsync(idsForm)
      flash('success', 'Intrusion Detection settings saved and fail2ban restarted')
    } catch (err: any) {
      flash('error', err?.response?.data?.error || err?.message || 'Failed to save settings')
    }
  }

  const handleStop = async () => {
    try {
      await stopMutation.mutateAsync()
      flash('success', 'Fail2ban stopped')
    } catch (err: any) {
      flash('error', err?.response?.data?.error || err?.message || 'Failed to stop')
    }
  }

  const handleRestart = async () => {
    try {
      await restartMutation.mutateAsync()
      flash('success', 'Fail2ban restarted')
    } catch (err: any) {
      flash('error', err?.response?.data?.error || err?.message || 'Failed to restart')
    }
  }

  const handleUnban = async (ip: string) => {
    try {
      await unbanMutation.mutateAsync(ip)
      flash('success', `Unbanned ${ip}`)
    } catch (err: any) {
      flash('error', err?.response?.data?.error || err?.message || 'Failed to unban')
    }
  }

  const isSaving = addMutation.isPending || updateMutation.isPending
  const isIdsActioning = stopMutation.isPending || restartMutation.isPending || updateIdsMutation.isPending

  const totalBanned = data?.totalBanned ?? 0

  const updateIdsField = (key: string, value: string) => {
    setIdsForm(p => ({ ...p, [key]: value }))
    setIdsEdited(true)
  }

  const ZONE_COLS: { key: string; label: string }[] = [
    { key: 'external', label: 'Internet' },
    { key: 'internal', label: 'Local' },
    { key: 'other', label: 'Other' },
    { key: 'reject', label: 'Reject' },
  ]

  const toggleSvcZone = (svcId: string, zone: string) => {
    setSvcZones((prev) => {
      const cur = prev[svcId] || []
      const next = cur.includes(zone) ? cur.filter((z) => z !== zone) : [...cur, zone]
      return { ...prev, [svcId]: next }
    })
    setSvcEdited(true)
  }

  const handleSvcSave = async () => {
    if (!fwServices) return
    const changed: Record<string, string[]> = {}
    for (const svc of fwServices) {
      const orig = JSON.stringify([...svc.zones].sort())
      const cur = JSON.stringify([...(svcZones[svc.id] || [])].sort())
      if (orig !== cur) changed[svc.id] = svcZones[svc.id] || []
    }
    if (Object.keys(changed).length === 0) return
    try {
      await updateFwServicesMutation.mutateAsync(changed)
      flash('success', 'Firewall services updated and applied')
      setSvcEdited(false)
    } catch (err: any) {
      flash('error', err?.response?.data?.error || err?.message || 'Failed to update services')
    }
  }

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <div className="page-title">PBX Firewall</div>
            <div className="page-subtitle">Firewall, Fail2ban, and network security status</div>
          </div>
          <div className="header-actions">
            <button className="ghost-btn" onClick={handleRefresh} disabled={isFetching}>
              <RefreshCw size={14} className={isFetching ? 'spin' : ''} />
              <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>{notification.msg}</div>
        )}

        {error && (
          <div className="notification error">
            {(error as any)?.response?.data?.error || (error as Error).message || 'Failed to load firewall info'}
          </div>
        )}

        {isLoading && !data && (
          <div className="loading-state">Connecting to PBX and fetching firewall status...</div>
        )}

        {data && (
          <>
            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-icon"><Shield size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">FreePBX Firewall</div>
                  <div className="metric-value">
                    <span className={`status-badge ${data.firewallStatus === 'active' ? 'status-online' : 'status-offline'}`}>
                      {data.firewallStatus}
                    </span>
                  </div>
                </div>
              </div>

              <div className="metric-card">
                <div className="metric-icon"><ShieldCheck size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">Fail2ban</div>
                  <div className="metric-value">
                    <span className={`status-badge ${data.fail2banStatus === 'active' ? 'status-online' : 'status-offline'}`}>
                      {data.fail2banStatus}
                    </span>
                  </div>
                </div>
              </div>

              <div className="metric-card">
                <div className="metric-icon"><Ban size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">Currently Banned</div>
                  <div className="metric-value">
                    <span className={`status-badge ${totalBanned > 0 ? 'status-warn' : 'status-online'}`}>
                      {totalBanned} IP{totalBanned !== 1 ? 's' : ''}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Intrusion Detection */}
            <div className="section-divider"><span>Intrusion Detection</span></div>
            {idsLoading ? (
              <div className="loading-state" style={{ padding: '24px 0' }}>Loading intrusion detection...</div>
            ) : ids ? (
              <div className="ids-card">
                <div className="ids-status-row">
                  <div className="ids-status-left">
                    <span className="ids-status-label">Status</span>
                    <span className={`status-badge ${ids.status === 'running' ? 'status-online' : 'status-offline'}`}>
                      {ids.status}
                    </span>
                  </div>
                  <div className="ids-status-actions">
                    {canEdit && (
                      <button className="ghost-btn small danger" onClick={handleStop} disabled={isIdsActioning}>
                        Stop
                      </button>
                    )}
                    {canEdit && (
                      <button className="ghost-btn small" onClick={handleRestart} disabled={isIdsActioning}>
                        Restart
                      </button>
                    )}
                  </div>
                </div>

                <div className="ids-fields">
                  <div className="ids-field">
                    <label>Ban Time (seconds)</label>
                    <input
                      type="text"
                      className="text-input"
                      value={idsForm.bantime}
                      onChange={(e) => updateIdsField('bantime', e.target.value)}
                    />
                    <span className="field-hint">How long an IP stays banned (e.g. 180000 = ~50 hours)</span>
                  </div>
                  <div className="ids-field">
                    <label>Max Retry</label>
                    <input
                      type="text"
                      className="text-input"
                      value={idsForm.maxretry}
                      onChange={(e) => updateIdsField('maxretry', e.target.value)}
                    />
                    <span className="field-hint">Failed attempts before ban</span>
                  </div>
                  <div className="ids-field">
                    <label>Find Time (seconds)</label>
                    <input
                      type="text"
                      className="text-input"
                      value={idsForm.findtime}
                      onChange={(e) => updateIdsField('findtime', e.target.value)}
                    />
                    <span className="field-hint">Time window for counting retries (e.g. 600 = 10 min)</span>
                  </div>
                </div>

                <div className="ids-field" style={{ marginTop: 16 }}>
                  <label>Whitelist</label>
                  <textarea
                    className="text-input ids-textarea"
                    value={idsForm.whitelist}
                    onChange={(e) => updateIdsField('whitelist', e.target.value)}
                    rows={3}
                  />
                  <span className="field-hint">
                    {ids.whitelistMode === 'synced'
                      ? 'Space-separated IPs that are never banned. Synced with the firewall: these IPs are also added to the Trusted zone.'
                      : 'Space-separated IPs that are never banned'}
                  </span>
                  {ids.whitelistMode === 'synced' && ids.effectiveWhitelist && (
                    <span className="field-hint">
                      Effective whitelist (includes firewall zones): {ids.effectiveWhitelist}
                    </span>
                  )}
                </div>

                <div className="ids-save-row">
                  <button
                    className="primary-btn"
                    onClick={handleIdsSave}
                    disabled={!canEdit || !idsEdited || isIdsActioning}
                  >
                    {updateIdsMutation.isPending ? 'Saving...' : 'Save Intrusion Detection'}
                  </button>
                </div>

                {/* Banned IPs */}
                {ids.banned.length > 0 && (
                  <div className="ids-banned-section">
                    <div className="ids-banned-header">IPs that are currently banned</div>
                    <div className="table-wrap">
                      <table className="ext-table">
                        <thead>
                          <tr>
                            <th>IP Address</th>
                            <th>Jail</th>
                            <th style={{ width: 70 }}></th>
                          </tr>
                        </thead>
                        <tbody>
                          {ids.banned.map((b) => (
                            <tr key={`${b.ip}-${b.jail}`}>
                              <td className="mono-val">{b.ip}</td>
                              <td>{b.jail}</td>
                              <td>
                                {canEdit && (
                                  <button
                                    className="ghost-btn small"
                                    onClick={() => handleUnban(b.ip)}
                                    disabled={unbanMutation.isPending}
                                    title="Unban this IP"
                                  >
                                    <Unlock size={13} />
                                    <span>Unban</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {/* Known Networks */}
            <div className="section-header-row">
              <div className="section-divider"><span>Known Networks</span></div>
              {canEdit && (
                <button className="ghost-btn small" onClick={openCreate}>
                  <Plus size={14} />
                  <span>Add Network</span>
                </button>
              )}
            </div>
            {networksLoading ? (
              <div className="loading-state" style={{ padding: '24px 0' }}>Loading networks...</div>
            ) : networks && networks.length > 0 ? (
              <div className="table-wrap">
                <table className="ext-table">
                  <thead>
                    <tr>
                      <th>Network / Host</th>
                      <th>Assigned Zone</th>
                      <th>Description</th>
                      <th style={{ width: 70 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {networks.map((n) => (
                      <tr key={n.network}>
                        <td className="mono-val">{n.network}</td>
                        <td>{zoneLabel(n.zone)}</td>
                        <td className="desc-cell">{n.description || <span className="muted">—</span>}</td>
                        <td>
                          <div className="actions-cell">
                            {canEdit && (
                              <button className="icon-action" onClick={() => openEdit(n)} title="Edit"><PenSquare size={14} /></button>
                            )}
                            {canEdit && (
                              <button className="icon-action delete" onClick={() => setDeleteTarget(n)} title="Remove"><Trash size={14} /></button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-hint">No network definitions found</div>
            )}

            {/* Open Ports */}
            <div className="section-divider"><span>Open Ports (External Zone)</span></div>
            {data.openPorts.length > 0 ? (
              <div className="table-wrap">
                <table className="ext-table">
                  <thead>
                    <tr>
                      <th>Port</th>
                      <th>Protocol</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.openPorts.map((entry) => {
                      const [port, proto] = entry.split('/')
                      return (
                        <tr key={entry}>
                          <td className="mono-val">{port}</td>
                          <td>{proto.toUpperCase()}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-hint">No external-zone ports detected (firewall may not be using FreePBX zones)</div>
            )}

            {/* Firewall Services */}
            <div className="section-divider"><span>Firewall Services</span></div>
            {fwServicesLoading ? (
              <div className="loading-state" style={{ padding: '24px 0' }}>Loading firewall services...</div>
            ) : fwServices && fwServices.length > 0 ? (
              <div className="ids-card">
                <div className="table-wrap" style={{ border: 'none' }}>
                  <table className="ext-table">
                    <thead>
                      <tr>
                        <th>Service</th>
                        {ZONE_COLS.map((z) => (
                          <th key={z.key} style={{ textAlign: 'center' }}>{z.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {fwServices.map((svc) => {
                        const curZones = svcZones[svc.id] || []
                        return (
                          <tr key={svc.id}>
                            <td>
                              <div className="svc-name">{svc.name}</div>
                              {svc.descr && <div className="svc-descr">{svc.descr}</div>}
                            </td>
                            {ZONE_COLS.map((z) => {
                              const isActive = curZones.includes(z.key)
                              const isDisabled = z.key === 'reject' && svc.noreject
                              return (
                                <td key={z.key} style={{ textAlign: 'center' }}>
                                  <button
                                    className={`zone-pill ${isActive ? 'zone-active' : ''} ${isDisabled ? 'zone-disabled' : ''}`}
                                    onClick={() => !isDisabled && toggleSvcZone(svc.id, z.key)}
                                    disabled={isDisabled}
                                    title={isDisabled ? 'Reject is not available for this service' : `${isActive ? 'Disable' : 'Enable'} ${z.label} for ${svc.name}`}
                                  >
                                    {z.label}
                                  </button>
                                </td>
                              )
                            })}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="ids-save-row">
                  <button
                    className="primary-btn"
                    onClick={handleSvcSave}
                    disabled={!canEdit || !svcEdited || updateFwServicesMutation.isPending}
                  >
                    {updateFwServicesMutation.isPending ? 'Saving...' : 'Save Services'}
                  </button>
                </div>
              </div>
            ) : !fwServicesLoading ? (
              <div className="empty-hint">No firewall services detected</div>
            ) : null}

            {/* Fail2ban Jails */}
            <div className="section-divider"><span>Fail2ban Jails</span></div>
            {data.jails.length > 0 ? (
              <div className="table-wrap">
                <table className="ext-table">
                  <thead>
                    <tr>
                      <th>Jail</th>
                      <th>Currently Banned</th>
                      <th>Total Banned</th>
                      <th>Currently Failed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.jails.map((jail) => (
                      <tr key={jail.name}>
                        <td className="jail-name">{jail.name}</td>
                        <td className="mono-val">{jail.currentlyBanned}</td>
                        <td className="mono-val">{jail.totalBanned}</td>
                        <td className="mono-val">{jail.currentlyFailed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-hint">No Fail2ban jails detected</div>
            )}

            {/* Listening Services */}
            <div className="section-divider"><span>Listening Services</span></div>
            {data.listeningServices.length > 0 ? (
              <div className="table-wrap">
                <table className="ext-table">
                  <thead>
                    <tr>
                      <th>Protocol</th>
                      <th>Address</th>
                      <th>Process</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.listeningServices.map((svc, i) => (
                      <tr key={i}>
                        <td>{svc.proto.toUpperCase()}</td>
                        <td className="mono-val">{svc.address}</td>
                        <td>{svc.process}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-hint">No listening services detected</div>
            )}
          </>
        )}
      </div>

      {/* Add / Edit Network Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{editTarget ? 'Edit Network' : 'Add Network'}</h2>

            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Network / Host</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. 192.168.1.0/24 or 10.0.0.1"
                value={form.network}
                onChange={(e) => setForm((p) => ({ ...p, network: e.target.value }))}
                disabled={!!editTarget}
                autoFocus={!editTarget}
              />
              {editTarget && <span className="field-hint">Network address cannot be changed. Remove and re-add to change it.</span>}
            </div>

            <div className="modal-field">
              <label>Assigned Zone</label>
              <select
                className="text-input"
                value={form.zone}
                onChange={(e) => setForm((p) => ({ ...p, zone: e.target.value }))}
              >
                {ZONE_OPTIONS.map((z) => (
                  <option key={z.value} value={z.value}>{z.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Description</label>
              <input
                type="text"
                className="text-input"
                placeholder="Optional label for this network"
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              />
            </div>

            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setShowModal(false)}>Cancel</button>
              <button className="primary-btn" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Remove Network</h2>
            <p className="modal-body">
              Are you sure you want to remove <strong>{deleteTarget.network}</strong>
              {deleteTarget.description ? ` (${deleteTarget.description})` : ''} from the firewall? This will take effect immediately.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button className="delete-btn-confirm" onClick={handleDelete} disabled={removeMutation.isPending}>
                {removeMutation.isPending ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .ext-container {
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
          margin-bottom: 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
        }
        .header-actions {
          display: flex;
          gap: 10px;
          flex-shrink: 0;
        }
        .ghost-btn {
          padding: 8px 16px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 13px;
          cursor: pointer;
          color: #37352f;
          white-space: nowrap;
          font-family: inherit;
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .ghost-btn:hover:not(:disabled) {
          background: #f7f6f3;
        }
        .ghost-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .ghost-btn.small {
          padding: 6px 12px;
          font-size: 12px;
        }
        .ghost-btn.danger {
          color: #c0362c;
          border-color: #f0b8b4;
        }
        .ghost-btn.danger:hover:not(:disabled) {
          background: #fce8e6;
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
        }
        .primary-btn:hover:not(:disabled) {
          background: var(--app-accent-hover);
        }
        .primary-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .notification {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .notification.success {
          background: #dbf5e0;
          color: #1a7f37;
          border: 1px solid #a3d9b1;
        }
        .notification.error {
          background: #fce8e6;
          color: #c0362c;
          border: 1px solid #f0b8b4;
        }
        .loading-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
          font-size: 14px;
        }

        /* Metric cards */
        .metrics-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 14px;
          margin-bottom: 8px;
        }
        @media (max-width: 700px) {
          .metrics-grid { grid-template-columns: 1fr; }
        }
        .metric-card {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 18px 20px;
          display: flex;
          align-items: center;
          gap: 14px;
        }
        .metric-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border-radius: 8px;
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
          flex-shrink: 0;
        }
        .metric-body {
          min-width: 0;
        }
        .metric-label {
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          margin-bottom: 2px;
        }
        .metric-value {
          font-size: 18px;
          font-weight: 600;
          color: #37352f;
          font-variant-numeric: tabular-nums;
          letter-spacing: -0.3px;
        }

        /* Section divider */
        .section-divider {
          display: flex;
          align-items: center;
          gap: 12px;
          margin: 20px 0 16px;
          color: #787774;
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          flex: 1;
        }
        .section-divider::before,
        .section-divider::after {
          content: '';
          flex: 1;
          height: 1px;
          background: #e9e9e7;
        }
        .section-header-row {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        /* IDS card */
        .ids-card {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 20px 24px;
        }
        .ids-status-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 20px;
          padding-bottom: 16px;
          border-bottom: 1px solid #f1f1ef;
        }
        .ids-status-left {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .ids-status-label {
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
        }
        .ids-status-actions {
          display: flex;
          gap: 8px;
        }
        .ids-fields {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 16px;
        }
        @media (max-width: 700px) {
          .ids-fields { grid-template-columns: 1fr; }
        }
        .ids-field {
          display: flex;
          flex-direction: column;
        }
        .ids-field label {
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .ids-textarea {
          resize: vertical;
          min-height: 60px;
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
          font-size: 12px;
          line-height: 1.6;
        }
        .ids-save-row {
          display: flex;
          justify-content: flex-end;
          margin-top: 20px;
          padding-top: 16px;
          border-top: 1px solid #f1f1ef;
        }
        .ids-banned-section {
          margin-top: 20px;
          padding-top: 16px;
          border-top: 1px solid #f1f1ef;
        }
        .ids-banned-header {
          font-size: 13px;
          font-weight: 600;
          color: #c0362c;
          margin-bottom: 12px;
        }

        /* Table */
        .table-wrap {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: auto;
        }
        .ids-card .table-wrap {
          border: 1px solid #f0b8b4;
        }
        .ext-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        .ext-table th {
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
        .ext-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
        }
        .ext-table tbody tr:last-child td {
          border-bottom: none;
        }
        .ext-table tbody tr:hover {
          background: #fafaf9;
        }
        .status-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 400;
          white-space: nowrap;
          line-height: 1.4;
          border: none;
          text-transform: capitalize;
        }
        .status-badge.status-online {
          background-color: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .status-badge.status-offline {
          background-color: rgba(235, 87, 87, 0.12);
          color: #d1242f;
        }
        .status-badge.status-warn {
          background-color: #fff3e0;
          color: #e65100;
        }
        .mono-val {
          font-variant-numeric: tabular-nums;
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
          font-size: 12px;
        }
        .jail-name {
          font-weight: 500;
        }
        .desc-cell {
          max-width: 200px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .muted {
          color: #a5a5a0;
        }
        .empty-hint {
          font-size: 13px;
          color: #a5a5a0;
          padding: 12px 0;
        }
        .actions-cell {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 1px;
        }
        .icon-action {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          border-radius: 7px;
          border: none;
          background: none;
          color: #5f5e59;
          cursor: pointer;
          transition: background 0.15s, color 0.15s;
        }
        .icon-action:hover:not(:disabled) {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
        }
        .icon-action.delete:hover:not(:disabled) {
          background: #fce8e6;
          color: #c0362c;
        }
        .text-input {
          width: 100%;
          border: 1px solid #e9e9e7;
          border-radius: 7px;
          padding: 9px 12px;
          background: #fff;
          font-size: 13px;
          color: #37352f;
          box-sizing: border-box;
          font-family: inherit;
        }
        .text-input:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }
        .text-input:disabled {
          background: #f7f6f3;
          color: #a5a5a0;
          cursor: not-allowed;
        }
        .field-hint {
          display: block;
          font-size: 11px;
          color: #a5a5a0;
          margin-top: 4px;
        }

        /* Modal */
        .modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.4);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }
        .modal {
          background: #fff;
          border-radius: 8px;
          padding: 28px 32px;
          width: 480px;
          max-width: 92vw;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
          font-family: inherit;
        }
        .modal-small {
          width: 400px;
        }
        .modal-title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px;
        }
        .modal-body {
          font-size: 14px;
          color: #37352f;
          line-height: 1.6;
          margin: 0 0 20px;
        }
        .modal-field {
          margin-bottom: 16px;
        }
        .modal-field label {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 24px;
        }
        .delete-btn-confirm {
          padding: 8px 18px;
          background: #c0362c;
          color: #fff;
          border: none;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          font-family: inherit;
        }
        .delete-btn-confirm:hover:not(:disabled) {
          background: #a22e25;
        }
        .delete-btn-confirm:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        /* Firewall services */
        .svc-name {
          font-weight: 600;
          font-size: 13px;
          color: #37352f;
        }
        .svc-descr {
          font-size: 11px;
          color: #a5a5a0;
          margin-top: 2px;
          max-width: 320px;
          line-height: 1.4;
        }
        .zone-pill {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 64px;
          padding: 4px 12px;
          border-radius: 5px;
          font-size: 12px;
          font-weight: 500;
          font-family: inherit;
          cursor: pointer;
          border: 1px solid #e9e9e7;
          background: #f7f6f3;
          color: #787774;
          transition: background 0.15s, color 0.15s, border-color 0.15s;
        }
        .zone-pill:hover:not(:disabled) {
          background: #eeeeed;
          border-color: #d7d5d1;
        }
        .zone-pill.zone-active {
          background: var(--app-accent);
          color: #fff;
          border-color: var(--app-accent);
        }
        .zone-pill.zone-active:hover:not(:disabled) {
          background: var(--app-accent-hover);
          border-color: var(--app-accent-hover);
        }
        .zone-pill.zone-disabled {
          opacity: 0.35;
          cursor: not-allowed;
        }

        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        :global(.spin) {
          animation: spin 1s linear infinite;
        }
      `}</style>
    </DashboardLayout>
  )
}
