'use client'

// -----------------------------------------------------------------------------------------
// Extensions page — native Asterisk backend.
//
// It presents the Extensions UI (grouped-by-type
// table, per-type permission gating, create/edit/delete modal with a clear field order,
// labels, hints and checkbox look) and talks to the per-account Asterisk tenant. The code is
// written fresh for our data model: no GraphQL, no physical-device/ATA provisioning, no
// bulk-edit machinery.
//
// Design notes:
//   * Presence: instead of one Online/Offline badge, we show ONE small dot per registered
//     DEVICE (wisecall purple when online, gray when offline). The browser webphone device
//     shows as a same-size globe icon. Hover reveals "t1003-500 · Online · 32ms · primary".
//   * Webphone LAUNCH lives in the top-left sidebar (per-user, resolved by assigned user),
//     not per row.
//   * Device MANAGEMENT (add/reveal/regenerate/remove SIP devices, physical phones) is
//     deferred to the future Devices page; the modal shows a READ-ONLY device list
//     ("Manage device assignments from the Devices page.").
// -----------------------------------------------------------------------------------------

import { useCallback, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import { useUser } from '@/hooks/use-user'
import { useTenantAccountId } from '@/contexts/TenantScopeContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAccountMembers } from '@/hooks/use-account-management'
import {
  useAsteriskExtensions,
  useAsteriskExtensionStatuses,
  useCreateAsteriskExtension,
  useUpdateAsteriskExtension,
  useDeleteAsteriskExtension,
  useRevealAsteriskDeviceSecret,
  useRegenerateAsteriskDeviceSecret,
  useAddAsteriskDevice,
  useRemoveAsteriskDevice,
  useEnableAsteriskWebphone,
  useDisableAsteriskWebphone,
} from '@/hooks/use-asterisk-extensions'
import { useAsteriskCos } from '@/hooks/use-asterisk-cos'
import { useNumbersList } from '@/hooks/use-numbers'
import { useAdminSites } from '@/hooks/use-admin-sites'
import SiteOptions, { defaultSiteId } from '@/components/ui/SiteOptions'
import { callerIdNumbers, formatPhoneNumber, phoneNumberLabel } from '@/lib/phone-numbers'
import { autoTransportLabel, transportOptionLabel } from '@/lib/sip-transports'
import { usePhoneTransports } from '@/hooks/use-global-provision-settings'
import {
  EXTENSION_TYPES,
  EXTENSION_TYPE_LABELS as TYPE_LABELS,
  SIP_TRANSPORTS,
  SIP_TRANSPORT_LABELS,
  VOICEMAIL_OPTIONS,
  VOICEMAIL_OPTION_DEFAULTS,
  VOICEMAIL_OPTION_LABELS,
  extensionTypePermissionKey,
} from '@wisecall/types'
import type {
  AsteriskExtension,
  AsteriskExtensionType,
  AsteriskExtensionDevice,
  AsteriskTransport,
  AsteriskExtensionStatusMap,
  VoicemailOption,
} from '@wisecall/types'

import { Globe, SquarePen, Trash, Eye, EyeOff, SquareCheck, Square, RotateCw, Plus } from 'lucide-react'
import { apiErrorMessage } from '@/lib/api-errors'

type DeviceState = { online: boolean; rttMs: number | null; ip?: string | null }

/** Random SIP password (A–Z a–z 0–9, no ambiguous punctuation). */
function generateRandomSecret(length = 24) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const arr = new Uint8Array(length)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => chars[b % chars.length]).join('')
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
  if (st?.online && st.ip) parts.push(st.ip)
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
        <Globe size={8} strokeWidth={2.75} />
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
  siteId: string
  assignedNumberId: string
  outboundNumberId: string
  cosId: string
  transport: AsteriskTransport
  secret: string
  vmEnable: boolean
  vmPassword: string
  vmOptions: Record<VoicemailOption, boolean>
  voicemailToEmail: string
  webphoneEnabled: boolean
}

const EMPTY_FORM: ExtForm = {
  type: 'user',
  extension: '',
  assignedUserId: '',
  name: '',
  siteId: '',
  assignedNumberId: '',
  outboundNumberId: '',
  cosId: '',
  transport: '',
  secret: '',
  vmEnable: false,
  vmPassword: '',
  vmOptions: { ...VOICEMAIL_OPTION_DEFAULTS },
  voicemailToEmail: '',
  webphoneEnabled: false,
}

export default function ExtensionsView() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const tenantAccountId = useTenantAccountId()
  const effectiveAccountId = tenantAccountId || currentUser?.accountId || null
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })

  const isPlatformAdmin = isSuperAdmin(currentUser)
  const isAllowed = isPlatformAdmin || hasPermission(myPermissions, 'extensions.view')
  const canEdit = isPlatformAdmin || hasPermission(myPermissions, 'extensions.edit')
  const canDelete = isPlatformAdmin || hasPermission(myPermissions, 'extensions.delete')
  const canViewNumbers = isPlatformAdmin || hasPermission(myPermissions, 'numbers.view')

  const hasScopedPermission = useCallback(
    (key: string) => isPlatformAdmin || hasPermission(myPermissions, key),
    [isPlatformAdmin, myPermissions]
  )
  const canAccessExtensionType = useCallback(
    (type: AsteriskExtensionType, action: 'view' | 'edit' | 'delete') =>
      hasScopedPermission(extensionTypePermissionKey(type, action)),
    [hasScopedPermission]
  )

  const { data, isLoading, error } = useAsteriskExtensions({ enabled: isAllowed })
  const { data: statuses } = useAsteriskExtensionStatuses({ enabled: isAllowed })
  const { data: cosData } = useAsteriskCos({ enabled: isAllowed })
  const { data: phoneTransports } = usePhoneTransports()
  const classes = useMemo(() => cosData?.classes || [], [cosData])
  const { data: numbersData } = useNumbersList({ enabled: isAllowed && canViewNumbers })
  const numbers = useMemo(() => numbersData?.numbers || [], [numbersData])
  const { data: members } = useAccountMembers(effectiveAccountId, { enabled: !!effectiveAccountId })
  const { data: sites = [] } = useAdminSites(effectiveAccountId, { enabled: !!effectiveAccountId && isAllowed })

  const createMutation = useCreateAsteriskExtension()
  const updateMutation = useUpdateAsteriskExtension()
  const deleteMutation = useDeleteAsteriskExtension()
  const revealMutation = useRevealAsteriskDeviceSecret()
  const regenerateDeviceMutation = useRegenerateAsteriskDeviceSecret()
  const addDeviceMutation = useAddAsteriskDevice()
  const removeDeviceMutation = useRemoveAsteriskDevice()
  const enableWebphoneMutation = useEnableAsteriskWebphone()
  const disableWebphoneMutation = useDisableAsteriskWebphone()

  const [modalOpen, setModalOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<AsteriskExtension | null>(null)
  const [form, setForm] = useState<ExtForm>(EMPTY_FORM)
  const [showSecret, setShowSecret] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskExtension | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [saving, setSaving] = useState(false)

  // Per-device password reveal state (deviceId -> plaintext / open flag) + per-row busy id.
  const [deviceSecrets, setDeviceSecrets] = useState<Record<string, string>>({})
  const [deviceRevealOpen, setDeviceRevealOpen] = useState<Record<string, boolean>>({})
  const [deviceBusyId, setDeviceBusyId] = useState<string | null>(null)
  const [removeDeviceTarget, setRemoveDeviceTarget] = useState<AsteriskExtensionDevice | null>(null)
  // Add-device inline row.
  const [addDeviceOpen, setAddDeviceOpen] = useState(false)
  const [addDeviceLabel, setAddDeviceLabel] = useState('')
  const [addDeviceTransport, setAddDeviceTransport] = useState<AsteriskTransport>('')

  // Account members shaped for the Assigned-User dropdown.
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

  // User extensions are at their assigned user's site; other types pick their own.
  const formSiteId = form.type === 'user' ? null : form.siteId || defaultSiteId(sites)

  const memberName = useCallback(
    (userId: string | null) => {
      if (!userId) return ''
      const u = assignableUsers.find((m) => m.id === userId)
      return u ? (u.fullName || u.email) : ''
    },
    [assignableUsers]
  )

  const extensions = useMemo(() => data?.extensions || [], [data])
  const visibleExtensions = useMemo(
    () => extensions.filter((e) => canAccessExtensionType(e.type, 'view')),
    [extensions, canAccessExtensionType]
  )
  const grouped = useMemo(() => {
    const byNumber = (a: AsteriskExtension, b: AsteriskExtension) =>
      a.extension.localeCompare(b.extension, undefined, { numeric: true })
    return EXTENSION_TYPES.map((type) => ({
      type,
      items: visibleExtensions.filter((e) => e.type === type).sort(byNumber),
    })).filter((g) => g.items.length > 0)
  }, [visibleExtensions])

  const editableTypes = useMemo(
    () => EXTENSION_TYPES.filter((t) => canEdit && canAccessExtensionType(t, 'edit')),
    [canEdit, canAccessExtensionType]
  )

  // User id → extension number for users assigned elsewhere (greyed out in the Assigned User dropdown).
  const assignedUserElsewhere = useMemo(() => {
    const map = new Map<string, string>()
    for (const e of extensions) {
      if (e.type === 'user' && e.assignedUserId && e.id !== editTarget?.id) map.set(e.assignedUserId, e.extension)
    }
    return map
  }, [extensions, editTarget])

  const numberById = new Map(numbers.map((n) => [n.id, n]))
  const assignedNumberText = (ext: AsteriskExtension) => {
    const assigned = ext.assignedNumberId ? numberById.get(ext.assignedNumberId) : null
    return assigned ? formatPhoneNumber(assigned.number) : '\u2014'
  }
  // A fax extension owns a Fax number, any other extension a Direct number.
  const isFaxType = form.type === 'fax'
  const ownedTypeLabel = isFaxType ? 'Fax' : 'Direct'
  // Unassigned numbers of that type, plus the one this extension already has.
  const assignedNumberOptions = numbers.filter(
    (n) => n.type === (isFaxType ? 'fax' : 'direct') && (!n.destType || n.extensionId === editTarget?.id)
  )
  const selectedAssigned = form.assignedNumberId ? numberById.get(form.assignedNumberId) : null
  const defaultCallerIdLabel = selectedAssigned
    ? `${ownedTypeLabel} number (${formatPhoneNumber(selectedAssigned.number)})`
    : 'Outbound route default'

  const notConnected =
    (error as { response?: { status?: number } } | null)?.response?.status === 400

  if (status === 'loading' || isUserLoading) {
    return <div />
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!isAllowed) {
    if (!isPermsLoading) redirect('/console/accounts')
    return null
  }

  const notify = (type: 'success' | 'error' | 'info', message: string) => setNotification({ type, message })

  // Keep display name in sync with the assigned user's full name.
  const handleAssignedUserChange = (userId: string) => {
    const u = assignableUsers.find((m) => m.id === userId)
    setForm((p) => ({ ...p, assignedUserId: userId, name: u?.fullName || '', voicemailToEmail: u?.email || '' }))
  }

  const handleTypeChange = (next: AsteriskExtensionType) => {
    setForm((prev) => {
      // The webphone is per user, so only user extensions can have one.
      const updates: Partial<ExtForm> = { type: next, webphoneEnabled: next === 'user' && prev.webphoneEnabled }
      // Fax extensions own a Fax number and have no voicemail; other types own a Direct number.
      if ((next === 'fax') !== (prev.type === 'fax')) updates.assignedNumberId = ''
      if (next === 'fax') updates.vmEnable = false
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

  /** Clear the per-device reveal / add-device UI state (called on every modal open/close). */
  const resetDeviceUiState = () => {
    setDeviceSecrets({})
    setDeviceRevealOpen({})
    setDeviceBusyId(null)
    setRemoveDeviceTarget(null)
    setAddDeviceOpen(false)
    setAddDeviceLabel('')
    setAddDeviceTransport('')
  }

  const openCreate = () => {
    setEditTarget(null)
    setShowSecret(false)
    resetDeviceUiState()
    setForm({ ...EMPTY_FORM, type: editableTypes[0] || 'user', secret: generateRandomSecret() })
    setModalOpen(true)
  }

  const openEdit = async (ext: AsteriskExtension) => {
    setEditTarget(ext)
    setShowSecret(false)
    resetDeviceUiState()
    setForm({
      type: ext.type,
      extension: ext.extension,
      assignedUserId: ext.assignedUserId || '',
      name: ext.displayName || '',
      siteId: ext.siteId || '',
      assignedNumberId: ext.assignedNumberId || '',
      outboundNumberId: ext.outboundNumberId || '',
      cosId: ext.cosId || '',
      transport: (ext.device?.transport as AsteriskTransport) || '',
      secret: '',
      vmEnable: ext.voicemailEnabled,
      vmPassword: '',
      vmOptions: {
        voicemailSkipPin: ext.voicemailSkipPin,
        voicemailSayCallerId: ext.voicemailSayCallerId,
        voicemailEnvelope: ext.voicemailEnvelope,
      },
      voicemailToEmail: ext.email || '',
      webphoneEnabled: ext.webphoneEnabled,
    })
    setModalOpen(true)
    // Prefill the Password field from the primary device's secret (encrypted at rest, so we
    // reveal the primary device).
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
    resetDeviceUiState()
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
    const webphoneEnabled = form.type === 'user' && form.webphoneEnabled
    const numberPicks = canViewNumbers
      ? { assignedNumberId: form.assignedNumberId || null, outboundNumberId: form.outboundNumberId || null }
      : {}

    setSaving(true)
    try {
      if (isCreating) {
        const res = await createMutation.mutateAsync({
          extension: form.extension,
          type: form.type,
          assignedUserId,
          displayName,
          email: email || undefined,
          siteId: formSiteId,
          ...numberPicks,
          cosId: form.cosId || null,
          webrtc: false, // desk SIP line; the browser webphone is a separate -wp device
          transport: form.transport,
          sipSecret: form.secret || undefined,
          voicemailEnabled: form.vmEnable,
          voicemailPin: form.vmEnable ? form.vmPassword : undefined,
          ...form.vmOptions,
        })
        if (webphoneEnabled && res.data?.id) {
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
            siteId: formSiteId,
            ...numberPicks,
            cosId: form.cosId || null,
            transport: form.transport,
            sipSecret: form.secret || undefined,
            voicemailEnabled: form.vmEnable,
            voicemailPin: form.vmEnable && form.vmPassword ? form.vmPassword : undefined,
            ...form.vmOptions,
          },
        })
        // Reconcile webphone toggle.
        if (webphoneEnabled !== editTarget.webphoneEnabled) {
          if (webphoneEnabled) await enableWebphoneMutation.mutateAsync(editTarget.id)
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

  const isPrimaryDevice = (device: AsteriskExtensionDevice, ext: AsteriskExtension) =>
    deviceRole(device, ext) === 'primary'

  // Reveal/hide a device's password. Primary uses the already-revealed form.secret (the top
  // Password field), so no extra fetch; other devices are fetched on demand and cached.
  const toggleDeviceReveal = async (ext: AsteriskExtension, device: AsteriskExtensionDevice) => {
    const willOpen = !deviceRevealOpen[device.id]
    if (willOpen && !isPrimaryDevice(device, ext) && deviceSecrets[device.id] === undefined) {
      setDeviceBusyId(device.id)
      try {
        const res = await revealMutation.mutateAsync({ extId: ext.id, deviceId: device.id })
        setDeviceSecrets((p) => ({ ...p, [device.id]: res.sipSecret }))
      } catch (e) {
        notify('error', apiErrorMessage(e, 'Failed to reveal password.'))
        setDeviceBusyId(null)
        return
      }
      setDeviceBusyId(null)
    }
    setDeviceRevealOpen((p) => ({ ...p, [device.id]: willOpen }))
  }

  const regenerateDevice = async (ext: AsteriskExtension, device: AsteriskExtensionDevice) => {
    setDeviceBusyId(device.id)
    try {
      const res = await regenerateDeviceMutation.mutateAsync({ extId: ext.id, deviceId: device.id })
      const newSecret = res.data.sipSecret
      setDeviceSecrets((p) => ({ ...p, [device.id]: newSecret }))
      setDeviceRevealOpen((p) => ({ ...p, [device.id]: true }))
      // Keep the standalone primary Password field in sync with the primary device.
      if (isPrimaryDevice(device, ext)) setForm((p) => ({ ...p, secret: newSecret }))
      notify(res.warning ? 'info' : 'success', res.warning || 'Password regenerated.')
    } catch (e) {
      notify('error', apiErrorMessage(e, 'Failed to regenerate password.'))
    } finally {
      setDeviceBusyId(null)
    }
  }

  const handleAddDevice = async (ext: AsteriskExtension) => {
    setDeviceBusyId('add')
    try {
      const res = await addDeviceMutation.mutateAsync({
        extId: ext.id,
        input: {
          label: addDeviceLabel.trim() || undefined,
          transport: addDeviceTransport || undefined,
        },
      })
      setAddDeviceOpen(false)
      setAddDeviceLabel('')
      setAddDeviceTransport('')
      notify(res.warning ? 'info' : 'success', res.warning || `Device ${res.data.sipUsername} added.`)
    } catch (e) {
      notify('error', apiErrorMessage(e, 'Failed to add device.'))
    } finally {
      setDeviceBusyId(null)
    }
  }

  const confirmRemoveDevice = async () => {
    if (!removeDeviceTarget || !editTarget) return
    setDeviceBusyId(removeDeviceTarget.id)
    try {
      await removeDeviceMutation.mutateAsync({ extId: editTarget.id, deviceId: removeDeviceTarget.id })
      setRemoveDeviceTarget(null)
      notify('success', 'Device removed.')
    } catch (e) {
      notify('error', apiErrorMessage(e, 'Failed to remove device.'))
    } finally {
      setDeviceBusyId(null)
    }
  }

  const isUserType = form.type === 'user'
  // Device list reflects live data so it stays current after changes elsewhere.
  const liveEditTarget = editTarget ? extensions.find((e) => e.id === editTarget.id) || editTarget : null

  return (
    <>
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
                    <col style={{ width: '9%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '15%' }} />
                    <col style={{ width: '15%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '7%' }} />
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '8%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Extension</th>
                      <th>Type</th>
                      <th>Display Name</th>
                      <th>Assigned User</th>
                      <th>Device</th>
                      <th>VM</th>
                      {canViewNumbers && <th>Number</th>}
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
                      // Hardware phones linked to this extension's SIP devices (label + model),
                      // de-duped across devices.
                      const hardware = Array.from(new Set(
                        (ext.devices || [])
                          .map((d) => d.linkedHardware)
                          .filter((h): h is NonNullable<typeof h> => !!h)
                          .map((h) => [h.label, h.model].filter(Boolean).join(' ').trim())
                          .filter(Boolean)
                      ))
                      const deviceText = hardware.length ? hardware.join(', ') : '\u2014'
                      return (
                        <tr key={ext.id}>
                          <td className="ext-number">{ext.extension}</td>
                          <td className="type-cell">{TYPE_LABELS[ext.type]}</td>
                          <td className="text-cell">{ext.displayName || '\u2014'}</td>
                          <td className="assigned-cell">{assigned || '\u2014'}</td>
                          <td className="text-cell" title={hardware.join(', ')}>{deviceText}</td>
                          <td className="text-cell">{ext.voicemailEnabled ? 'On' : '\u2014'}</td>
                          {canViewNumbers && <td className="text-cell">{assignedNumberText(ext)}</td>}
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
                                  <SquarePen size={13} />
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

      {/* Create / Edit modal. */}
      {modalOpen && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{editTarget ? `Edit Extension ${editTarget.extension}` : 'New Extension'}</h2>

            <div className="modal-field">
              <label>Type</label>
              <select
                className="text-input"
                value={form.type}
                onChange={(e) => handleTypeChange(e.target.value as AsteriskExtensionType)}
                autoFocus
              >
                {(editTarget ? EXTENSION_TYPES : editableTypes).map((t) => (
                  <option key={t} value={t} disabled={!canAccessExtensionType(t, 'edit')}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>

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
                />
                <span className="field-hint">3 to 6 digits. Registration username is {data?.tenant?.tenantIdTag}-{form.extension || '<ext>'}.</span>
              </div>
            )}

            {isUserType && (
              <div className="modal-field">
                <label>Assigned User</label>
                <select
                  className="text-input"
                  value={form.assignedUserId}
                  onChange={(e) => handleAssignedUserChange(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {assignableUsers.map((u) => {
                    const takenBy = assignedUserElsewhere.get(u.id)
                    return (
                      <option key={u.id} value={u.id} disabled={!!takenBy}>
                        {takenBy ? `${u.label} - ${takenBy}` : u.label}
                      </option>
                    )
                  })}
                </select>
                <span className="field-hint">The user&apos;s full name will be synced as the extension display name.</span>
              </div>
            )}

            {(form.type === 'department' || form.type === 'common_area' || form.type === 'room' || form.type === 'fax') && (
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

            {formSiteId !== null && (
              <div className="modal-field">
                <label>Site</label>
                <select
                  className="text-input"
                  value={formSiteId}
                  onChange={(e) => setForm((p) => ({ ...p, siteId: e.target.value }))}
                >
                  <SiteOptions sites={sites} />
                </select>
                <span className="field-hint">Calls go out with this site&apos;s Main number unless the extension or route picks another.</span>
              </div>
            )}

            <div className="modal-field">
              <label>Class of Service</label>
              <select
                className="text-input"
                value={form.cosId}
                onChange={(e) => setForm((p) => ({ ...p, cosId: e.target.value }))}
              >
                <option value="">Default{classes.some((c) => c.isDefault) ? '' : ' (all routes)'}</option>
                {classes
                  .filter((c) => !c.isDefault)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
              <span className="field-hint">Which outbound routes this extension may use. Default allows all routes.</span>
            </div>

            <div className="modal-field">
              <label>Transport</label>
              <select
                className="text-input"
                value={form.transport}
                onChange={(e) => setForm((p) => ({ ...p, transport: e.target.value as AsteriskTransport }))}
              >
                <option value="">{autoTransportLabel(phoneTransports)}</option>
                {SIP_TRANSPORTS.map((t) => (
                  <option key={t} value={t}>{transportOptionLabel(t, phoneTransports)}</option>
                ))}
              </select>
              <span className="field-hint">How the desk phone connects. Phones set up from the Devices page use it; Ports and the Auto default are set on the Yealink provisioning page. The browser webphone always uses WSS.</span>
            </div>

            <div className="modal-field">
              <label>Password</label>
              <div className="password-row">
                <div className="password-input-wrap">
                  <input
                    // Always a plain text input (never type="password"), masked with CSS when
                    // hidden. Using type="password" made Chrome's password manager offer to
                    // "update your WiseCall password" every time the modal unmounted (Save OR
                    // Cancel). With no password field in the DOM the manager never engages —
                    // no save/update prompt, no autofill pairing.
                    type="text"
                    className={`text-input password-input${showSecret ? '' : ' secret-masked'}`}
                    name="asterisk-sip-secret"
                    autoComplete="off"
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

            {!isFaxType && (
              <>
                <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, vmEnable: !p.vmEnable }))}>
                  <button type="button" className={`icon-action bulk-check ${form.vmEnable ? 'bulk-check-selected' : ''}`}>
                    {form.vmEnable ? <SquareCheck size={15} /> : <Square size={15} />}
                  </button>
                  <span>Enable Voicemail</span>
                </div>

                {form.vmEnable && (
                  <>
                    <div className="modal-field">
                      <label>Voicemail Password</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="text-input"
                        autoComplete="off"
                        placeholder={editTarget ? 'Leave blank to keep current' : 'Numeric PIN'}
                        value={form.vmPassword}
                        onChange={(e) => setForm((p) => ({ ...p, vmPassword: e.target.value.replace(/\D/g, '') }))}
                      />
                    </div>
                    {VOICEMAIL_OPTIONS.map((option) => (
                      <div
                        key={option}
                        className="modal-field check-row"
                        onClick={() => setForm((p) => ({ ...p, vmOptions: { ...p.vmOptions, [option]: !p.vmOptions[option] } }))}
                      >
                        <button type="button" className={`icon-action bulk-check ${form.vmOptions[option] ? 'bulk-check-selected' : ''}`}>
                          {form.vmOptions[option] ? <SquareCheck size={15} /> : <Square size={15} />}
                        </button>
                        <span>{VOICEMAIL_OPTION_LABELS[option]}</span>
                      </div>
                    ))}
                  </>
                )}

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
                      autoComplete="off"
                      placeholder="name@example.com"
                      value={form.voicemailToEmail}
                      onChange={(e) => setForm((p) => ({ ...p, voicemailToEmail: e.target.value }))}
                    />
                    <span className="field-hint">Optional. Voicemails received at this extension are sent here. Leave blank to disable.</span>
                  </div>
                )}
              </>
            )}

            {isUserType && (
              <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, webphoneEnabled: !p.webphoneEnabled }))}>
                <button type="button" className={`icon-action bulk-check ${form.webphoneEnabled ? 'bulk-check-selected' : ''}`}>
                  {form.webphoneEnabled ? <SquareCheck size={15} /> : <Square size={15} />}
                </button>
                <span>Enable Webphone</span>
              </div>
            )}

            {canViewNumbers && (
              <>
                <div className="section-divider"><span>Numbers</span></div>
                <div className="modal-field">
                  <label>{ownedTypeLabel} Number</label>
                  <select
                    className="text-input"
                    value={form.assignedNumberId}
                    onChange={(e) => setForm((p) => ({ ...p, assignedNumberId: e.target.value }))}
                  >
                    <option value="">None</option>
                    {assignedNumberOptions.map((n) => (
                      <option key={n.id} value={n.id}>{phoneNumberLabel(n)}</option>
                    ))}
                  </select>
                  <span className="field-hint">Rings this extension and is its outbound caller ID. Lists {ownedTypeLabel} numbers not assigned elsewhere.</span>
                </div>
                <div className="modal-field">
                  <label>Outbound Caller ID</label>
                  <select
                    className="text-input"
                    value={form.outboundNumberId}
                    onChange={(e) => setForm((p) => ({ ...p, outboundNumberId: e.target.value }))}
                  >
                    <option value="">{defaultCallerIdLabel}</option>
                    {callerIdNumbers(numbers).map((n) => (
                      <option key={n.id} value={n.id}>{phoneNumberLabel(n)}</option>
                    ))}
                  </select>
                  <span className="field-hint">Without its own number, calls use the outbound route&apos;s number if it picks one, otherwise the site&apos;s Main number.</span>
                </div>
              </>
            )}

            {/* Devices. Primary shows first; each row can reveal/regenerate its SIP password,
                extra devices can be removed, and new SIP devices can be added (edit mode). */}
            <div className="section-divider"><span>Devices</span></div>
            <div className="modal-field">
              {!editTarget ? (
                <span className="device-hint">Save the extension to add more devices. The primary device uses the Password above.</span>
              ) : (() => {
                const activeExt = liveEditTarget || editTarget
                if (!activeExt) return <span className="device-none">No devices assigned</span>
                const devs = orderedDevices(activeExt)
                return (
                  <>
                    <div className="device-list">
                      {devs.length === 0 ? (
                        <span className="device-none">No devices assigned</span>
                      ) : devs.map((d) => {
                        const role = deviceRole(d, activeExt)
                        const isPrimary = role === 'primary'
                        const isWebphone = role === 'webphone'
                        const open = !!deviceRevealOpen[d.id]
                        const secret = isPrimary ? form.secret : (deviceSecrets[d.id] ?? '')
                        const busy = deviceBusyId === d.id
                        return (
                          <div key={d.id} className="device-item">
                            <div className="device-main">
                              <PresenceIndicator device={d} ext={activeExt} statuses={statuses} />
                              <code>{d.sipUsername}</code>
                              <span className="device-role">{role} · {d.webrtc ? 'wss' : (d.transport || 'auto')}</span>
                              {d.linkedHardware && (
                                <span className="device-role">
                                  · {d.linkedHardware.label || d.linkedHardware.model || 'hardware'}
                                  {d.linkedHardware.model ? ` (${d.linkedHardware.model})` : ''}
                                </span>
                              )}
                              <div className="device-actions">
                                <button
                                  type="button"
                                  className="dev-link"
                                  onClick={() => toggleDeviceReveal(activeExt, d)}
                                  disabled={busy}
                                  title={open ? 'Hide password' : 'Reveal password'}
                                >
                                  {open ? <EyeOff size={13} /> : <Eye size={13} />}
                                </button>
                                <button
                                  type="button"
                                  className="dev-link"
                                  onClick={() => regenerateDevice(activeExt, d)}
                                  disabled={busy}
                                  title="Regenerate password"
                                >
                                  <RotateCw size={13} />
                                </button>
                                {!isPrimary && !isWebphone && (
                                  <button
                                    type="button"
                                    className="dev-link danger"
                                    onClick={() => setRemoveDeviceTarget(d)}
                                    disabled={busy}
                                    title="Remove device"
                                  >
                                    <Trash size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                            {open && <code className="device-secret">{secret || '(empty)'}</code>}
                          </div>
                        )
                      })}
                    </div>

                    {addDeviceOpen ? (
                      <div className="device-add-row">
                        <input
                          type="text"
                          className="text-input"
                          autoComplete="off"
                          placeholder="Label (optional)"
                          value={addDeviceLabel}
                          onChange={(e) => setAddDeviceLabel(e.target.value)}
                        />
                        <select
                          className="text-input"
                          value={addDeviceTransport}
                          onChange={(e) => setAddDeviceTransport(e.target.value as AsteriskTransport)}
                        >
                          <option value="">Auto</option>
                          {SIP_TRANSPORTS.map((t) => (
                            <option key={t} value={t}>{SIP_TRANSPORT_LABELS[t]}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="ghost-btn small"
                          onClick={() => handleAddDevice(activeExt)}
                          disabled={deviceBusyId === 'add'}
                        >
                          {deviceBusyId === 'add' ? 'Adding…' : 'Add'}
                        </button>
                        <button
                          type="button"
                          className="dev-link"
                          onClick={() => { setAddDeviceOpen(false); setAddDeviceLabel(''); setAddDeviceTransport('') }}
                          disabled={deviceBusyId === 'add'}
                          title="Cancel"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="dev-add-btn" onClick={() => setAddDeviceOpen(true)}>
                        <Plus size={13} /> Add device
                      </button>
                    )}
                  </>
                )
              })()}
              <span className="field-hint">Each device is a separate SIP login that rings with this extension. The browser webphone (user extensions only) is managed by the Enable Webphone checkbox.</span>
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

      {/* Remove device confirm */}
      {removeDeviceTarget && (
        <div className="modal-overlay" onClick={() => setRemoveDeviceTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Remove Device</h2>
            <p className="modal-body">
              Remove device <strong>{removeDeviceTarget.sipUsername}</strong> from this extension? Any phone using these credentials will stop registering. This cannot be undone.
            </p>
            <div className="modal-actions">
              <button
                className="ghost-btn"
                onClick={() => setRemoveDeviceTarget(null)}
                disabled={deviceBusyId === removeDeviceTarget.id}
              >
                Cancel
              </button>
              <button
                className="delete-btn-confirm"
                onClick={confirmRemoveDevice}
                disabled={deviceBusyId === removeDeviceTarget.id}
              >
                {deviceBusyId === removeDeviceTarget.id ? 'Removing...' : 'Remove'}
              </button>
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
        .secret-masked { -webkit-text-security: disc; }
        .eye-toggle { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: none; border: none; cursor: pointer; padding: 4px; color: #787774; display: flex; align-items: center; justify-content: center; border-radius: 4px; }
        .eye-toggle:hover { color: #37352f; background: #f0f0ee; }
        .section-divider { display: flex; align-items: center; gap: 12px; margin: 20px 0 16px; color: #787774; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
        .section-divider::before, .section-divider::after { content: ''; flex: 1; height: 1px; background: #e9e9e7; }
        .device-list { display: flex; flex-direction: column; gap: 8px; }
        .device-item { display: flex; flex-direction: column; gap: 4px; padding: 2px 0; }
        .device-main { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #37352f; }
        .device-main code { font-size: 12px; }
        .device-role { font-size: 11px; color: #9ca3af; }
        .device-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; }
        .dev-link { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 24px; height: 24px; padding: 0 6px; border: none; background: none; color: #6b7280; cursor: pointer; border-radius: 6px; font-family: inherit; font-size: 12px; }
        .dev-link:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .dev-link.danger:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .dev-link:disabled { opacity: 0.4; cursor: not-allowed; }
        .device-secret { font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; background: #f7f6f3; padding: 4px 8px; border-radius: 6px; margin-left: 20px; word-break: break-all; }
        .device-add-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
        .device-add-row .text-input { flex: 1; }
        .device-add-row select.text-input { flex: 0 0 92px; }
        .dev-add-btn { display: inline-flex; align-items: center; gap: 5px; margin-top: 10px; background: none; border: none; padding: 0; color: var(--app-accent); font-size: 12px; cursor: pointer; font-family: inherit; }
        .dev-add-btn:hover { text-decoration: underline; }
        .device-none { font-size: 13px; color: #a5a5a0; }
        .device-hint { font-size: 13px; color: #a5a5a0; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </>
  )
}
