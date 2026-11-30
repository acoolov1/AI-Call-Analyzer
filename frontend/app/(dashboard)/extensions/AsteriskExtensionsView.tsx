'use client'

// -----------------------------------------------------------------------------------------
// Extensions page — native Asterisk backend.
//
// Rendered by app/(dashboard)/extensions/page.tsx for accounts whose pbx_platform is
// 'asterisk'. It mirrors the FreePBX Extensions UI (same grouped-by-type table, same
// per-type permission gating, same create/edit/delete modal — identical field order,
// labels, hints and checkbox look), but talks to the per-account Asterisk tenant instead
// of a FreePBX box. The code is written fresh for our data model (it is NOT a copy of the
// FreePBX page): no GraphQL, no physical-device/ATA provisioning, no bulk-edit machinery.
//
// Differences from FreePBX, by design:
//   * Presence: instead of one Online/Offline badge, we show ONE small dot per registered
//     DEVICE (wisecall purple when online, gray when offline). The browser webphone device
//     shows as a same-size globe icon. Hover reveals "t1003-500 · Online · 32ms · primary".
//   * Webphone LAUNCH lives in the top-left sidebar (per-user, resolved by assigned user),
//     not per row.
//   * Device MANAGEMENT (add/reveal/regenerate/remove SIP devices, physical phones) is
//     deferred to the future Devices page; the modal shows a READ-ONLY device list, exactly
//     like FreePBX ("Manage device assignments from the Devices page.").
// -----------------------------------------------------------------------------------------

import { useCallback, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { usePrimaryAccountMembers } from '@/hooks/use-admin-members'
import { getExtensionTypePermissionKey } from '@/lib/permission-definitions'
import {
  useAsteriskExtensions,
  useAsteriskExtensionStatuses,
  useCreateAsteriskExtension,
  useUpdateAsteriskExtension,
  useDeleteAsteriskExtension,
  useRevealAsteriskDeviceSecret,
  useEnableAsteriskWebphone,
  useDisableAsteriskWebphone,
} from '@/hooks/use-asterisk-extensions'
import { ASTERISK_EXTENSION_TYPES } from '@/lib/asterisk'
import type {
  AsteriskExtension,
  AsteriskExtensionType,
  AsteriskExtensionDevice,
  AsteriskTransport,
  AsteriskExtensionStatusMap,
} from '@/lib/asterisk'
import { Globe, PenSquare, Trash, Eye, EyeOff, CheckSquare2, Square } from 'lucide-react'

const TYPE_LABELS: Record<AsteriskExtensionType, string> = {
  user: 'User',
  department: 'Department',
  common_area: 'Common Area',
  room: 'Room',
}

type DeviceState = { online: boolean; rttMs: number | null }

/** FreePBX-parity random SIP password (A–Z a–z 0–9, no ambiguous punctuation). */
function generateRandomSecret(length = 24) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const arr = new Uint8Array(length)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => chars[b % chars.length]).join('')
}

function apiErrorMessage(e: unknown, fallback = 'Request failed.') {
  const v = e as { response?: { data?: { error?: string; message?: string } }; message?: string }
  return v?.response?.data?.error || v?.response?.data?.message || v?.message || fallback
}

/** Role label for a device within its extension (primary desk line / webphone / extra). */
function deviceRole(device: AsteriskExtensionDevice, ext: AsteriskExtension): 'primary' | 'webphone' | 'device' {
  if (device.sipUsername.endsWith('-wp')) return 'webphone'
  if (ext.device && device.sipUsername === ext.device.sipUsername) return 'primary'
  return 'device'
}

/** Stable display order: primary first, extra devices, webphone last. */
function orderedDevices(ext: AsteriskExtension): AsteriskExtensionDevice[] {
  const rank = (d: AsteriskExtensionDevice) => {
    const r = deviceRole(d, ext)
    return r === 'primary' ? 0 : r === 'webphone' ? 2 : 1
  }
  return [...(ext.devices || [])].sort((a, b) => rank(a) - rank(b) || a.sipUsername.localeCompare(b.sipUsername))
}

/** Tooltip text for a presence indicator: "t1003-500 · Online · 32ms · primary". */
function presenceTitle(device: AsteriskExtensionDevice, role: string, st?: DeviceState) {
  const parts = [device.sipUsername, st?.online ? 'Online' : 'Offline']
  if (st?.online && st.rttMs != null) parts.push(`${st.rttMs}ms`)
  parts.push(role)
  return parts.join(' · ')
}

/** One presence indicator per device: dot for SIP, globe for the browser webphone. */
function PresenceIndicator({
  device,
  ext,
  statuses,
}: {
  device: AsteriskExtensionDevice
  ext: AsteriskExtension
  statuses?: AsteriskExtensionStatusMap
}) {
  const st = statuses?.[device.sipUsername]
  const role = deviceRole(device, ext)
  const online = !!st?.online
  const color = online ? 'var(--app-accent, #4f46e5)' : '#c7c6c2'
  const title = presenceTitle(device, role, st)
  // NOTE: inline styles (not CSS classes) — this is a standalone component, so the parent's
  // scoped `<style jsx>` rules do NOT apply here (that bug left the dots at 0×0 / invisible).
  if (role === 'webphone') {
    return (
      <span title={title} style={{ display: 'inline-flex', alignItems: 'center', color }}>
        <Globe size={12} strokeWidth={2.25} />
      </span>
    )
  }
  return (
    <span
      title={title}
      style={{ width: 8, height: 8, borderRadius: 9999, background: color, display: 'inline-block', flex: '0 0 auto' }}
    />
  )
}

interface ExtForm {
  type: AsteriskExtensionType
  extension: string
  assignedUserId: string
  name: string
  outboundCid: string
  transport: AsteriskTransport
  secret: string
  vmEnable: boolean
  vmPassword: string
  voicemailToEmail: string
  webphoneEnabled: boolean
}

const EMPTY_FORM: ExtForm = {
  type: 'user',
  extension: '',
  assignedUserId: '',
  name: '',
  outboundCid: '',
  transport: '',
  secret: '',
  vmEnable: false,
  vmPassword: '',
  voicemailToEmail: '',
  webphoneEnabled: false,
}

export default function AsteriskExtensionsView() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { selectedAccountId } = useAdminUser()
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })

  const isPlatformAdmin = isSuperAdmin(currentUser)
  const isAllowed = isPlatformAdmin || hasPermission(myPermissions, 'extensions.view')
  const canEdit = isPlatformAdmin || hasPermission(myPermissions, 'extensions.edit')
  const canDelete = isPlatformAdmin || hasPermission(myPermissions, 'extensions.delete')

  const hasScopedPermission = useCallback(
    (key: string) => isPlatformAdmin || hasPermission(myPermissions, key),
    [isPlatformAdmin, myPermissions]
  )
  const canAccessExtensionType = useCallback(
    (type: AsteriskExtensionType, action: 'view' | 'edit' | 'delete') =>
      hasScopedPermission(getExtensionTypePermissionKey(type, action)),
    [hasScopedPermission]
  )

  const { data, isLoading, error } = useAsteriskExtensions({ enabled: isAllowed })
  const { data: statuses } = useAsteriskExtensionStatuses({ enabled: isAllowed })
  const { data: members } = usePrimaryAccountMembers(effectiveAccountId, { enabled: !!effectiveAccountId })

  const createMutation = useCreateAsteriskExtension()
  const updateMutation = useUpdateAsteriskExtension()
  const deleteMutation = useDeleteAsteriskExtension()
  const revealMutation = useRevealAsteriskDeviceSecret()
  const enableWebphoneMutation = useEnableAsteriskWebphone()
  const disableWebphoneMutation = useDisableAsteriskWebphone()

  const [modalOpen, setModalOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<AsteriskExtension | null>(null)
  const [form, setForm] = useState<ExtForm>(EMPTY_FORM)
  const [showSecret, setShowSecret] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskExtension | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [saving, setSaving] = useState(false)

  // Account members shaped for the Assigned-User dropdown (same source as FreePBX).
  const assignableUsers = useMemo(() => {
    return (members || [])
      .map((m) => {
        const fullName = [m.firstName, m.lastName].filter(Boolean).join(' ').trim()
        const display = fullName || m.email
        return {
          id: m.id,
          fullName,
          email: m.email || '',
          label: fullName && m.email ? `${fullName} (${m.email})` : display,
        }
      })
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [members])

  const memberName = useCallback(
    (userId: string | null) => {
      if (!userId) return ''
      const u = assignableUsers.find((m) => m.id === userId)
      return u ? (u.fullName || u.email) : ''
    },
    [assignableUsers]
  )

  const extensions = data?.extensions || []
  const visibleExtensions = useMemo(
    () => extensions.filter((e) => canAccessExtensionType(e.type, 'view')),
    [extensions, canAccessExtensionType]
  )
  const grouped = useMemo(() => {
    const byNumber = (a: AsteriskExtension, b: AsteriskExtension) =>
      a.extension.localeCompare(b.extension, undefined, { numeric: true })
    return ASTERISK_EXTENSION_TYPES.map((type) => ({
      type,
      items: visibleExtensions.filter((e) => e.type === type).sort(byNumber),
    })).filter((g) => g.items.length > 0)
  }, [visibleExtensions])

  const editableTypes = useMemo(
    () => ASTERISK_EXTENSION_TYPES.filter((t) => canEdit && canAccessExtensionType(t, 'edit')),
    [canEdit, canAccessExtensionType]
  )

  const transports = data?.tenant?.connection?.transports
  const notConnected =
    (error as { response?: { status?: number } } | null)?.response?.status === 400

  if (status === 'loading' || isUserLoading) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!isAllowed) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const notify = (type: 'success' | 'error' | 'info', message: string) => setNotification({ type, message })

  // Keep display name in sync with the assigned user's full name (FreePBX behavior).
  const handleAssignedUserChange = (userId: string) => {
    const u = assignableUsers.find((m) => m.id === userId)
    setForm((p) => ({ ...p, assignedUserId: userId, name: u?.fullName || '', voicemailToEmail: u?.email || '' }))
  }

  const handleTypeChange = (next: AsteriskExtensionType) => {
    setForm((prev) => {
      const updates: Partial<ExtForm> = { type: next }
      if (next === 'user') {
        const u = assignableUsers.find((m) => m.id === prev.assignedUserId)
        updates.name = u?.fullName || ''
      } else if (next === 'room') {
        updates.name = 'Room'
        updates.assignedUserId = ''
      } else if (prev.type === 'user' || prev.type === 'room') {
        updates.name = ''
        updates.assignedUserId = ''
      }
      return { ...prev, ...updates }
    })
  }

  const openCreate = () => {
    setEditTarget(null)
    setShowSecret(false)
    setForm({ ...EMPTY_FORM, type: editableTypes[0] || 'user', secret: generateRandomSecret() })
    setModalOpen(true)
  }

  const openEdit = async (ext: AsteriskExtension) => {
    setEditTarget(ext)
    setShowSecret(false)
    setForm({
      type: ext.type,
      extension: ext.extension,
      assignedUserId: ext.assignedUserId || '',
      name: ext.displayName || '',
      outboundCid: ext.outboundCid || '',
      transport: (ext.device?.transport as AsteriskTransport) || '',
      secret: '',
      vmEnable: ext.voicemailEnabled,
      vmPassword: '',
      voicemailToEmail: ext.email || '',
      webphoneEnabled: ext.webphoneEnabled,
    })
    setModalOpen(true)
    // Prefill the Password field from the primary device's secret (FreePBX prefills from its
    // stored extPassword; ours is encrypted at rest, so we reveal the primary device).
    if (ext.device?.id) {
      try {
        const res = await revealMutation.mutateAsync({ extId: ext.id, deviceId: ext.device.id })
        setForm((p) => (p.extension === ext.extension ? { ...p, secret: res.sipSecret } : p))
      } catch {
        /* non-fatal: leave the field blank, the operator can Generate a new one */
      }
    }
  }

  const closeModal = () => {
    setModalOpen(false)
    setEditTarget(null)
    setShowSecret(false)
    setForm(EMPTY_FORM)
  }

  const handleSave = async () => {
    setNotification(null)
    const isCreating = !editTarget
    if (isCreating && !/^\d{3,6}$/.test(form.extension)) {
      notify('error', 'Extension must be 3 to 6 digits.')
      return
    }
    if (form.vmEnable && form.vmPassword && !/^\d{3,10}$/.test(form.vmPassword)) {
      notify('error', 'Voicemail PIN must be 3 to 10 digits.')
      return
    }

    // Display name: user → assigned user's full name; room → fixed "Room"; else the field.
    const assigned = assignableUsers.find((m) => m.id === form.assignedUserId) || null
    const assignedUserId = form.type === 'user' ? (form.assignedUserId || null) : null
    const displayName =
      form.type === 'user'
        ? (assigned?.fullName || form.extension || '')
        : form.type === 'room'
          ? 'Room'
          : form.name.trim()
    // Voicemail destination: user → assigned user's email; others → the editable field.
    const email = form.type === 'user' ? (assigned?.email || null) : (form.voicemailToEmail.trim() || null)

    setSaving(true)
    try {
      if (isCreating) {
        const res = await createMutation.mutateAsync({
          extension: form.extension,
          type: form.type,
          assignedUserId,
          displayName,
          email: email || undefined,
          outboundCid: form.outboundCid || undefined,
          webrtc: false, // desk SIP line; the browser webphone is a separate -wp device
          transport: form.transport,
          sipSecret: form.secret || undefined,
          voicemailEnabled: form.vmEnable,
          voicemailPin: form.vmEnable ? form.vmPassword : undefined,
        })
        if (form.webphoneEnabled && res.data?.id) {
          await enableWebphoneMutation.mutateAsync(res.data.id)
        }
        notify(res.warning ? 'info' : 'success', res.warning || `Extension ${form.extension} created.`)
      } else {
        const res = await updateMutation.mutateAsync({
          id: editTarget.id,
          input: {
            type: form.type,
            assignedUserId,
            displayName,
            email: email ?? '',
            outboundCid: form.outboundCid,
            transport: form.transport,
            sipSecret: form.secret || undefined,
            voicemailEnabled: form.vmEnable,
            voicemailPin: form.vmEnable && form.vmPassword ? form.vmPassword : undefined,
          },
        })
        // Reconcile webphone toggle.
        if (form.webphoneEnabled !== editTarget.webphoneEnabled) {
          if (form.webphoneEnabled) await enableWebphoneMutation.mutateAsync(editTarget.id)
          else await disableWebphoneMutation.mutateAsync(editTarget.id)
        }
        notify(res.warning ? 'info' : 'success', res.warning || 'Extension updated.')
      }
      closeModal()
    } catch (e) {
      notify('error', apiErrorMessage(e, 'Failed to save extension.'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    setSaving(true)
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      notify('success', `Extension ${deleteTarget.extension} deleted.`)
      setDeleteTarget(null)
    } catch (e) {
      notify('error', apiErrorMessage(e, 'Failed to delete extension.'))
    } finally {
      setSaving(false)
    }
  }

  const isUserType = form.type === 'user'
  // Read-only device list reflects live data so it stays current after changes elsewhere.
  const liveEditTarget = editTarget ? extensions.find((e) => e.id === editTarget.id) || editTarget : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Extensions</h1>
            <p className="page-subtitle">
              {data?.tenant
                ? `${visibleExtensions.length} extension${visibleExtensions.length !== 1 ? 's' : ''}`
                : ''}
            </p>
          </div>
          <div className="header-actions">
            {editableTypes.length > 0 && data?.tenant && (
              <button className="primary-btn" onClick={openCreate}>New</button>
            )}
          </div>
        </div>

        {notification && <div className={`notification ${notification.type}`}>{notification.message}</div>}
        {notConnected && (
          <div className="notification info">
            This account is not connected to an Asterisk tenant yet.
          </div>
        )}

        {isLoading && !data ? (
          <div className="loading-state">Loading extensions...</div>
        ) : visibleExtensions.length === 0 && !notConnected ? (
          <div className="empty-state">
            <p>No extensions available.</p>
            <p className="empty-hint">This account has no extensions for your current permissions.</p>
          </div>
        ) : (
          <div className="table-stack">
            {grouped.map(({ type, items }) => (
              <div key={type} className="table-wrap">
                <table className="ext-table">
                  <colgroup>
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '8%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '8%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Extension</th>
                      <th>Type</th>
                      <th>Display Name</th>
                      <th>Assigned User</th>
                      <th>VM</th>
                      <th>Outbound CID</th>
                      <th>Presence</th>
                      <th style={{ textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((ext) => {
                      const canEditThis = canEdit && canAccessExtensionType(ext.type, 'edit')
                      const canDeleteThis = canDelete && canAccessExtensionType(ext.type, 'delete')
                      const assigned = ext.type === 'user' ? memberName(ext.assignedUserId) : ''
                      const devices = orderedDevices(ext)
                      return (
                        <tr key={ext.id}>
                          <td className="ext-number">{ext.extension}</td>
                          <td className="type-cell">{TYPE_LABELS[ext.type]}</td>
                          <td className="text-cell">{ext.displayName || '\u2014'}</td>
                          <td className="assigned-cell">{assigned || '\u2014'}</td>
                          <td className="text-cell">{ext.voicemailEnabled ? 'On' : '\u2014'}</td>
                          <td className="text-cell">{ext.outboundCid || '\u2014'}</td>
                          <td className="status-cell">
                            <span className="presence-row">
                              {devices.length === 0
                                ? <span className="presence-none">{'\u2014'}</span>
                                : devices.map((d) => (
                                    <PresenceIndicator key={d.id} device={d} ext={ext} statuses={statuses} />
                                  ))}
                            </span>
                          </td>
                          <td>
                            <div className="actions-cell">
                              {canEditThis && (
                                <button className="icon-action" onClick={() => openEdit(ext)} title="Edit extension">
                                  <PenSquare size={13} />
                                </button>
                              )}
                              {canDeleteThis && (
                                <button
                                  className="icon-action delete"
                                  onClick={() => setDeleteTarget(ext)}
                                  disabled={deleteMutation.isPending}
                                  title="Delete extension"
                                >
                                  <Trash size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit modal — field order + labels mirror the FreePBX extension modal. */}
      {modalOpen && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{editTarget ? `Edit Extension ${editTarget.extension}` : 'New Extension'}</h2>

            {!editTarget && (
              <div className="modal-field">
                <label>Extension Number *</label>
                <input
                  type="text"
                  className="text-input"
                  inputMode="numeric"
                  placeholder="e.g. 200"
                  value={form.extension}
                  onChange={(e) => setForm((p) => ({ ...p, extension: e.target.value.replace(/\D/g, '') }))}
                  autoFocus
                />
                <span className="field-hint">3 to 6 digits. Registration username is {data?.tenant?.tenantIdTag}-{form.extension || '<ext>'}.</span>
              </div>
            )}

            <div className="modal-field">
              <label>Type</label>
              <select
                className="text-input"
                value={form.type}
                onChange={(e) => handleTypeChange(e.target.value as AsteriskExtensionType)}
                autoFocus={!!editTarget}
              >
                {(editTarget ? ASTERISK_EXTENSION_TYPES : editableTypes).map((t) => (
                  <option key={t} value={t} disabled={!canAccessExtensionType(t, 'edit')}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>

            {isUserType && (
              <div className="modal-field">
                <label>Assigned User</label>
                <select
                  className="text-input"
                  value={form.assignedUserId}
                  onChange={(e) => handleAssignedUserChange(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {assignableUsers.map((u) => (
                    <option key={u.id} value={u.id}>{u.label}</option>
                  ))}
                </select>
                <span className="field-hint">The user&apos;s full name will be synced as the extension display name.</span>
              </div>
            )}

            {(form.type === 'department' || form.type === 'common_area' || form.type === 'room') && (
              <div className="modal-field">
                <label>Display Name</label>
                <input
                  type="text"
                  className={`text-input${form.type === 'room' ? ' input-disabled' : ''}`}
                  value={form.type === 'room' ? 'Room' : form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  readOnly={form.type === 'room'}
                  tabIndex={form.type === 'room' ? -1 : undefined}
                />
              </div>
            )}

            <div className="modal-field">
              <label>Outbound CID</label>
              <input
                type="text"
                className="text-input"
                value={form.outboundCid}
                onChange={(e) => setForm((p) => ({ ...p, outboundCid: e.target.value }))}
              />
              <span className="field-hint">Overrides trunk caller ID for outbound calls</span>
            </div>

            <div className="modal-field">
              <label>Transport</label>
              <select
                className="text-input"
                value={form.transport}
                onChange={(e) => setForm((p) => ({ ...p, transport: e.target.value as AsteriskTransport }))}
              >
                <option value="">Auto (honor device)</option>
                <option value="udp">UDP · port {transports?.udp ?? 5060}</option>
                <option value="tcp">TCP · port {transports?.tcp ?? 5060}</option>
                <option value="tls">TLS · port {transports?.tls ?? 5061}</option>
              </select>
              <span className="field-hint">Transport for the primary desk device. The browser webphone always uses WSS.</span>
            </div>

            <div className="modal-field">
              <label>Password</label>
              <div className="password-row">
                <div className="password-input-wrap">
                  <input
                    type={showSecret ? 'text' : 'password'}
                    className="text-input password-input"
                    value={form.secret}
                    onChange={(e) => setForm((p) => ({ ...p, secret: e.target.value }))}
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    type="button"
                    className="eye-toggle"
                    onClick={() => setShowSecret((p) => !p)}
                    title={showSecret ? 'Hide password' : 'Show password'}
                  >
                    {showSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <button
                  type="button"
                  className="ghost-btn small"
                  onClick={() => setForm((p) => ({ ...p, secret: generateRandomSecret() }))}
                >
                  Generate
                </button>
              </div>
              <span className="field-hint">SIP registration password for the phone</span>
            </div>

            <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, vmEnable: !p.vmEnable }))}>
              <button type="button" className={`icon-action bulk-check ${form.vmEnable ? 'bulk-check-selected' : ''}`}>
                {form.vmEnable ? <CheckSquare2 size={15} /> : <Square size={15} />}
              </button>
              <span>Enable Voicemail</span>
            </div>

            {form.vmEnable && (
              <div className="modal-field">
                <label>Voicemail Password</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="text-input"
                  placeholder={editTarget ? 'Leave blank to keep current' : 'Numeric PIN'}
                  value={form.vmPassword}
                  onChange={(e) => setForm((p) => ({ ...p, vmPassword: e.target.value.replace(/\D/g, '') }))}
                />
              </div>
            )}

            <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, webphoneEnabled: !p.webphoneEnabled }))}>
              <button type="button" className={`icon-action bulk-check ${form.webphoneEnabled ? 'bulk-check-selected' : ''}`}>
                {form.webphoneEnabled ? <CheckSquare2 size={15} /> : <Square size={15} />}
              </button>
              <span>Enable Webphone</span>
            </div>

            {isUserType ? (
              <div className="modal-field">
                <label>Voicemail to email</label>
                <input
                  type="email"
                  className="text-input"
                  value={assignableUsers.find((u) => u.id === form.assignedUserId)?.email || ''}
                  placeholder="Assign a user to set the destination"
                  disabled
                />
                <span className="field-hint">User extensions automatically email voicemails to the assigned user&apos;s address.</span>
              </div>
            ) : (
              <div className="modal-field">
                <label>Voicemail to email</label>
                <input
                  type="email"
                  className="text-input"
                  placeholder="name@example.com"
                  value={form.voicemailToEmail}
                  onChange={(e) => setForm((p) => ({ ...p, voicemailToEmail: e.target.value }))}
                />
                <span className="field-hint">Optional. Voicemails received at this extension are sent here. Leave blank to disable.</span>
              </div>
            )}

            {/* Devices (read-only). Management lives on the Devices page (FreePBX parity). */}
            <div className="section-divider"><span>Devices</span></div>
            <div className="modal-field">
              {(() => {
                const devs = orderedDevices(liveEditTarget || editTarget || ({ devices: [] } as unknown as AsteriskExtension))
                if (!editTarget || devs.length === 0) return <span className="device-none">No devices assigned</span>
                return (
                  <div className="device-readonly-list">
                    {devs.map((d) => {
                      const role = deviceRole(d, liveEditTarget || editTarget)
                      return (
                        <div key={d.id} className="device-readonly-item">
                          <PresenceIndicator device={d} ext={liveEditTarget || editTarget} statuses={statuses} />
                          <code>{d.sipUsername}</code>
                          <span className="device-role">{role} · {d.webrtc ? 'wss' : (d.transport || 'auto')}</span>
                        </div>
                      )
                    })}
                  </div>
                )
              })()}
              <span className="field-hint">Manage device assignments from the Devices page.</span>
            </div>

            <div className="modal-actions">
              <button className="ghost-btn" onClick={closeModal}>Cancel</button>
              {canEdit && (
                <button className="primary-btn" onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving...' : (editTarget ? 'Save Changes' : 'Create Extension')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Extension</h2>
            <p className="modal-body">
              Are you sure you want to delete extension <strong>{deleteTarget.extension}</strong>
              {deleteTarget.displayName ? ` (${deleteTarget.displayName})` : ''}? This cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button className="delete-btn-confirm" onClick={handleDelete} disabled={saving}>
                {saving ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .ext-container { width: 100%; padding: 18px 32px 32px; font-family: inherit; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; }
        .header-actions { display: flex; gap: 10px; }
        .notification { padding: 12px 16px; border-radius: 8px; font-size: 14px; margin-bottom: 20px; border: 1px solid; }
        .notification.success { background: #d4edda; border-color: #c3e6cb; color: #155724; }
        .notification.error { background: #f8d7da; border-color: #f5c6cb; color: #721c24; }
        .notification.info { background: #d1ecf1; border-color: #bee5eb; color: #0c5460; }
        .loading-state, .empty-state { padding: 40px; text-align: center; color: #787774; background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; }
        .empty-hint { font-size: 12px; margin-top: 6px; }
        .table-stack { display: flex; flex-direction: column; gap: 24px; }
        .table-wrap { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: hidden; }
        .ext-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        .ext-table th { text-align: left; font-size: 11px; font-weight: 600; color: #787774; text-transform: uppercase; letter-spacing: 0.4px; padding: 10px 14px; border-bottom: 1px solid #e9e9e7; background: #fbfbfa; }
        .ext-table td { padding: 11px 14px; border-bottom: 1px solid #f0efed; font-size: 13px; color: #37352f; vertical-align: middle; }
        .ext-table tr:last-child td { border-bottom: none; }
        .ext-number { font-weight: 600; }
        .type-cell { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .text-cell, .assigned-cell { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .status-cell { white-space: nowrap; }
        .presence-row { display: inline-flex; align-items: center; gap: 7px; }
        .presence-none { color: #a5a5a0; }
        .actions-cell { display: flex; align-items: center; justify-content: center; gap: 2px; }
        .icon-action { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #5f5e59; cursor: pointer; transition: background 0.15s, color 0.15s; }
        .icon-action:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .icon-action.delete:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .icon-action:disabled { opacity: 0.35; cursor: not-allowed; }
        .bulk-check { width: auto; height: auto; padding: 4px; color: #787774; }
        .bulk-check:hover:not(:disabled) { color: var(--app-accent); background: none; }
        .bulk-check.bulk-check-selected { color: var(--app-accent); }
        .primary-btn { background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 7px; padding: 9px 18px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn { padding: 8px 14px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; color: #37352f; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #fcfcfb; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn.small { padding: 8px 12px; font-size: 12px; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 480px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-small { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { font-size: 14px; color: #37352f; line-height: 1.6; margin: 0 0 20px; }
        .modal-field { margin-bottom: 16px; }
        .modal-field label { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .text-input { width: 100%; border: 1px solid #e9e9e7; border-radius: 7px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .text-input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }
        .input-disabled { background: #f7f6f3 !important; color: #a5a5a0 !important; cursor: not-allowed; }
        .field-hint { display: block; font-size: 11px; color: #a5a5a0; margin-top: 4px; }
        .check-row { display: flex; align-items: center; gap: 4px; cursor: pointer; font-size: 14px; color: #37352f; }
        .password-row { display: flex; gap: 8px; }
        .password-input-wrap { flex: 1; position: relative; }
        .password-input { padding-right: 36px !important; }
        .eye-toggle { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: none; border: none; cursor: pointer; padding: 4px; color: #787774; display: flex; align-items: center; justify-content: center; border-radius: 4px; }
        .eye-toggle:hover { color: #37352f; background: #f0f0ee; }
        .section-divider { display: flex; align-items: center; gap: 12px; margin: 20px 0 16px; color: #787774; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
        .section-divider::before, .section-divider::after { content: ''; flex: 1; height: 1px; background: #e9e9e7; }
        .device-readonly-list { display: flex; flex-direction: column; gap: 6px; }
        .device-readonly-item { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #37352f; padding: 2px 0; }
        .device-readonly-item code { font-size: 12px; }
        .device-role { font-size: 11px; color: #9ca3af; }
        .device-none { font-size: 13px; color: #a5a5a0; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </DashboardLayout>
  )
}
