'use client'

import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useExtensionsList,
  useCreateExtension,
  useUpdateExtension,
  useDeleteExtension,
  useBulkDeleteExtensions,
  useBulkUpdateExtensionType,
  useAssignUserToExtension,
  useUnassignUserFromExtension,
  type Extension,
  type ExtensionOverview,
} from '@/hooks/use-extensions'
import { useDevicesList, useCreateDevice, type Device } from '@/hooks/use-devices'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { usePrimaryAccountMembers } from '@/hooks/use-admin-members'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { getExtensionTypePermissionKey } from '@/lib/permission-definitions'
import { Eye, EyeOff, PenSquare, Trash, CheckSquare2, Square, Globe } from 'lucide-react'
import AsteriskExtensionsView from './AsteriskExtensionsView'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'

/**
 * Route entry for the Extensions page. Accounts are split by PBX platform: FreePBX accounts
 * keep the existing page (FreepbxExtensionsView, below, unchanged); native-Asterisk accounts
 * get the Asterisk-backed Extensions view. Branching at this wrapper means only the chosen
 * view's hooks run, so a FreePBX account never fires Asterisk requests and vice-versa.
 *
 * Platform is read scope-aware (useResolvedPbxPlatform) so a super-admin viewing another
 * account branches on the SELECTED account, not their own.
 */
export default function ExtensionsPage() {
  const { data: platform, isLoading } = useResolvedPbxPlatform()
  if (isLoading && !platform) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (platform === 'asterisk') {
    return <AsteriskExtensionsView />
  }
  return <FreepbxExtensionsView />
}

function generateRandomSecret(length = 24) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const arr = new Uint8Array(length)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => chars[b % chars.length]).join('')
}

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v =
    e?.response?.data?.error ??
    e?.response?.data?.message ??
    e?.message ??
    null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try {
    return v ? JSON.stringify(v) : fallback
  } catch {
    return fallback
  }
}

function formatMac(raw: string) {
  const hex = raw.replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 12)
  const parts = hex.match(/.{1,2}/g)
  return parts ? parts.join(':') : hex
}

function autoFormatMac(input: string) {
  const hex = input.replace(/[^0-9a-fA-F]/g, '').slice(0, 12)
  const parts = hex.match(/.{1,2}/g)
  return parts ? parts.join(':') : hex
}

function formatIps(ips: string[]) {
  const list = (ips || []).filter(Boolean)
  if (list.length === 0) return ''
  if (list.length <= 2) return list.join(', ')
  return `${list.slice(0, 2).join(', ')} +${list.length - 2}`
}

function formatProvision(lp: any) {
  if (!lp?.createdAt) return ''
  try {
    const d = new Date(lp.createdAt)
    const t = Number.isFinite(d.getTime()) ? d.toLocaleString() : String(lp.createdAt)
    const s = String(lp.status || '').replace(/_/g, ' ')
    return s ? `${t} (${s})` : t
  } catch {
    return String(lp.createdAt)
  }
}

const EXTENSION_TYPES = ['user', 'department', 'common_area', 'room'] as const
const TYPE_LABELS: Record<string, string> = {
  user: 'User',
  department: 'Department',
  common_area: 'Common Area',
  room: 'Room',
}

interface ExtForm {
  extensionId: string
  type: string
  name: string
  outboundCid: string
  secret: string
  vmEnable: boolean
  vmPassword: string
  deviceIds: string[]
  assignedUserId: string
  voicemailToEmail: string
  webphoneEnabled: boolean
}

function getAssignedUserFullName(user?: { firstName?: string; lastName?: string } | null) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim()
}

function getEditDisplayName(ext: ExtensionOverview) {
  const extType = ext.type || 'user'
  if (extType === 'user') return ''
  if (extType === 'room') return 'Room'
  return String(ext.name || '').trim()
}

function ExtensionsTableColGroup({
  bulkEditMode,
  showIpColumn,
}: {
  bulkEditMode: boolean
  showIpColumn: boolean
}) {
  // Column order matches the <thead> below:
  // Extension, Type, Display Name, Assigned User, VM to Email, Outbound CID, Device, [IP], Last Provision, Status, [Actions]
  return (
    <colgroup>
      {bulkEditMode && <col style={{ width: '4%' }} />}
      {showIpColumn ? (
        <>
          <col style={{ width: '6%' }} />
          <col style={{ width: '7%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: '9%' }} />
          <col style={{ width: bulkEditMode ? '10%' : '9%' }} />
          <col style={{ width: '9%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: bulkEditMode ? '9%' : '8%' }} />
          <col style={{ width: '5%' }} />
          {!bulkEditMode && <col style={{ width: '7%' }} />}
        </>
      ) : (
        <>
          <col style={{ width: '7%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: '9%' }} />
          <col style={{ width: '10%' }} />
          <col style={{ width: '12%' }} />
          <col style={{ width: bulkEditMode ? '11%' : '10%' }} />
          <col style={{ width: '9%' }} />
          <col style={{ width: bulkEditMode ? '10%' : '9%' }} />
          <col style={{ width: '5%' }} />
          {!bulkEditMode && <col style={{ width: '7%' }} />}
        </>
      )}
    </colgroup>
  )
}

function FreepbxExtensionsView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const adminScope = { userId: selectedUserId, accountId: selectedAccountId }
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const { data: accountSettings } = useAccountSettings(effectiveAccountId)
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isPlatformAdmin = isSuperAdmin(currentUser)
  const isAllowed = isPlatformAdmin || hasPermission(myPermissions, 'extensions.view')
  const canEdit = hasPermission(myPermissions, 'extensions.edit')
  const canDelete = hasPermission(myPermissions, 'extensions.delete')
  const canViewDevices = isPlatformAdmin || hasPermission(myPermissions, 'devices.view')
  const showIpColumn = isPlatformAdmin

  const { data: extData, isLoading, error: listError } = useExtensionsList()
  const createMutation = useCreateExtension()
  const updateMutation = useUpdateExtension()
  const deleteMutation = useDeleteExtension()
  const bulkDeleteMutation = useBulkDeleteExtensions()
  const bulkUpdateTypeMutation = useBulkUpdateExtensionType()

  const { data: devicesData } = useDevicesList({ enabled: canViewDevices })
  const createDeviceMutation = useCreateDevice()
  const assignUserMutation = useAssignUserToExtension()
  const unassignUserMutation = useUnassignUserFromExtension()

  const targetAccountId = effectiveAccountId
  const { data: accountMembers } = usePrimaryAccountMembers(targetAccountId, { enabled: !!targetAccountId })

  const hasScopedPermission = useCallback(
      (permissionKey: string) => isPlatformAdmin || hasPermission(myPermissions, permissionKey),
    [isPlatformAdmin, myPermissions]
  )
  const canAccessExtensionType = useCallback(
    (extensionType: string | null | undefined, action: 'view' | 'edit' | 'delete') =>
      hasScopedPermission(getExtensionTypePermissionKey(extensionType || 'user', action)),
    [hasScopedPermission]
  )
  const extensions = ((extData?.extensions || []) as ExtensionOverview[]).slice().sort((a, b) =>
    a.extensionId.localeCompare(b.extensionId, undefined, { numeric: true })
  )
  const visibleExtensions = useMemo(
    () => extensions.filter((ext) => canAccessExtensionType(ext.type || 'user', 'view')),
    [extensions, canAccessExtensionType]
  )
  // Each type renders one card per shared device (2+ extensions, in device line/port order), placed
  // under the type of the device's first extension, followed by one card for the type's remaining
  // extensions. Extensions on multiple devices are never grouped.
  const groupedExtensions = useMemo(() => {
    const byNumber = (a: ExtensionOverview, b: ExtensionOverview) =>
      a.extensionId.localeCompare(b.extensionId, undefined, { numeric: true })
    const devicePosition = (ext: ExtensionOverview) => {
      const p = Number(ext.devices?.[0]?.position)
      return Number.isFinite(p) && p > 0 ? p : Number.MAX_SAFE_INTEGER
    }

    const membersByDevice = new Map<string, ExtensionOverview[]>()
    for (const ext of visibleExtensions) {
      const devs = Array.isArray(ext.devices) ? ext.devices : []
      if (devs.length !== 1 || !devs[0]?.deviceId) continue
      const deviceId = String(devs[0].deviceId)
      const list = membersByDevice.get(deviceId) || []
      list.push(ext)
      membersByDevice.set(deviceId, list)
    }

    const deviceGroups: { key: string; type: string; items: ExtensionOverview[]; anchor: ExtensionOverview }[] = []
    const grouped = new Set<string>()
    membersByDevice.forEach((list, deviceId) => {
      if (list.length < 2) return
      list.sort((a, b) => devicePosition(a) - devicePosition(b) || byNumber(a, b))
      list.forEach((e) => grouped.add(e.extensionId))
      const anchor = list.reduce((min, e) => (byNumber(e, min) < 0 ? e : min), list[0])
      deviceGroups.push({ key: `device-${deviceId}`, type: list[0].type || 'user', items: list, anchor })
    })

    const sections: { key: string; type: string; items: ExtensionOverview[] }[] = []
    for (const type of EXTENSION_TYPES) {
      deviceGroups
        .filter((g) => g.type === type)
        .sort((a, b) => byNumber(a.anchor, b.anchor))
        .forEach((g) => sections.push({ key: g.key, type, items: g.items }))
      const rest = visibleExtensions
        .filter((ext) => !grouped.has(ext.extensionId) && (ext.type || 'user') === type)
        .sort(byNumber)
      if (rest.length > 0) sections.push({ key: `type-${type}`, type, items: rest })
    }
    return sections
  }, [visibleExtensions])
  const editableExtensionTypes = useMemo(
    () => EXTENSION_TYPES.filter((type) => canEdit && canAccessExtensionType(type, 'edit')),
    [canEdit, canAccessExtensionType]
  )
  const deletableVisibleExtensions = useMemo(
    () => visibleExtensions.filter((ext) => canDelete && canAccessExtensionType(ext.type || 'user', 'delete')),
    [visibleExtensions, canDelete, canAccessExtensionType]
  )
  const deletableVisibleExtensionIds = useMemo(
    () => new Set(deletableVisibleExtensions.map((ext) => ext.extensionId)),
    [deletableVisibleExtensions]
  )
  // Extensions the caller can bulk-type-change: caller has edit permission on the current type
  // AND on at least one non-user target type. `user` is excluded from bulk targets because
  // assigning a user still requires the per-extension assign flow.
  const bulkTypeTargets = useMemo(
    () => (['room', 'department', 'common_area'] as const).filter((t) => canEdit && canAccessExtensionType(t, 'edit')),
    [canEdit, canAccessExtensionType]
  )
  const typeChangeableVisibleExtensions = useMemo(
    () =>
      bulkTypeTargets.length > 0
        ? visibleExtensions.filter((ext) => canEdit && canAccessExtensionType(ext.type || 'user', 'edit'))
        : [],
    [visibleExtensions, canEdit, canAccessExtensionType, bulkTypeTargets.length]
  )
  const typeChangeableVisibleExtensionIds = useMemo(
    () => new Set(typeChangeableVisibleExtensions.map((ext) => ext.extensionId)),
    [typeChangeableVisibleExtensions]
  )
  // The union: rows the user can either delete or type-change should be selectable in bulk mode.
  const bulkSelectableExtensions = useMemo(() => {
    const seen = new Set<string>()
    const combined: ExtensionOverview[] = []
    for (const ext of deletableVisibleExtensions) {
      if (!seen.has(ext.extensionId)) {
        seen.add(ext.extensionId)
        combined.push(ext)
      }
    }
    for (const ext of typeChangeableVisibleExtensions) {
      if (!seen.has(ext.extensionId)) {
        seen.add(ext.extensionId)
        combined.push(ext)
      }
    }
    return combined
  }, [deletableVisibleExtensions, typeChangeableVisibleExtensions])
  const bulkSelectableExtensionIds = useMemo(
    () => new Set(bulkSelectableExtensions.map((ext) => ext.extensionId)),
    [bulkSelectableExtensions]
  )
  const allDevices = (devicesData?.devices || []) as Device[]
  const devices = allDevices.filter((d) => d.type !== 'ata')

  const [editTarget, setEditTarget] = useState<ExtensionOverview | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Extension | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [showSecretInModal, setShowSecretInModal] = useState(false)
  const [vmPasswordTouched, setVmPasswordTouched] = useState(false)
  const vmPasswordTouchedRef = useRef(false)

  const [showDeviceModal, setShowDeviceModal] = useState(false)
  const [deviceModalError, setDeviceModalError] = useState<string | null>(null)
  const [isSavingDevice, setIsSavingDevice] = useState(false)
  const [deviceDraft, setDeviceDraft] = useState<{ mac: string; model: string }>({ mac: '', model: '' })

  const emptyForm = useCallback((): ExtForm => ({
    extensionId: '',
    type: 'room',
    name: 'Room',
    outboundCid: '',
    secret: generateRandomSecret(),
    vmEnable: true,
    vmPassword: '',
    deviceIds: [],
    assignedUserId: '',
    voicemailToEmail: '',
    webphoneEnabled: false,
  }), [])

  const [form, setForm] = useState<ExtForm>(emptyForm())
  const [isSaving, setIsSaving] = useState(false)
  const [assignError, setAssignError] = useState<string | null>(null)

  const assignableUsers = useMemo(() => {
    const currentAssigned = editTarget?.assignedUser ? [editTarget.assignedUser] : []
    const members = accountMembers || []
    const seen = new Set<string>()
    const list: { id: string; name: string; fullName: string; email: string; label: string }[] = []

    for (const m of members) {
      seen.add(m.id)
      const fullName = getAssignedUserFullName(m)
      const displayName = fullName || m.email
      list.push({
        id: m.id,
        name: displayName,
        fullName,
        email: m.email,
        label: displayName !== m.email ? `${displayName} (${m.email})` : displayName,
      })
    }
    for (const u of currentAssigned) {
      if (seen.has(u.userId)) continue
      const fullName = getAssignedUserFullName(u)
      const displayName = fullName || u.email
      list.push({
        id: u.userId,
        name: displayName,
        fullName,
        email: u.email,
        label: displayName !== u.email ? `${displayName} (${u.email})` : displayName,
      })
    }
    return list.sort((a, b) => a.name.localeCompare(b.name))
  }, [editTarget, accountMembers])

  const handleAssignedUserChange = useCallback((userId: string) => {
    setAssignError(null)
    setForm((prev) => ({ ...prev, assignedUserId: userId }))
  }, [])

  const handleTypeChange = useCallback((newType: string) => {
    setForm((prev) => {
      const updates: Partial<ExtForm> = { type: newType }
      if (newType !== 'user' && prev.type === 'user') {
        updates.assignedUserId = ''
      }
      if (newType === 'user') {
        updates.name = ''
      } else if (newType === 'room') {
        updates.name = 'Room'
        updates.assignedUserId = ''
      } else if (prev.type === 'user' || prev.type === 'room') {
        updates.name = ''
      }
      return { ...prev, ...updates }
    })
  }, [])

  const getEffectiveExtensionName = useCallback((draft: ExtForm, extensionId: string) => {
    const extType = draft.type || 'user'
    if (extType === 'room') return 'Room'
    if (extType === 'user') {
      const assignedUser = assignableUsers.find((user) => user.id === draft.assignedUserId)
      return assignedUser?.fullName || extensionId
    }
    return draft.name.trim() || extensionId
  }, [assignableUsers])

  const [bulkEditMode, setBulkEditMode] = useState(false)
  const [selectedExtIds, setSelectedExtIds] = useState<Set<string>>(new Set())
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false)
  const [showBulkTypeModal, setShowBulkTypeModal] = useState(false)
  const [bulkTypeChoice, setBulkTypeChoice] = useState<'room' | 'department' | 'common_area'>('room')

  const showModal = isCreating || editTarget !== null

  const ataDevicesForExt = useMemo(() => {
    const extId = editTarget?.extensionId || form.extensionId
    if (!extId) return []
    return allDevices.filter((d) => {
      if (d.type !== 'ata' || !Array.isArray(d.ataPorts)) return false
      return d.ataPorts.some((p: any) => String(p.ext_number).trim() === String(extId))
    })
  }, [allDevices, editTarget, form.extensionId])

  const resetVmPasswordTouched = useCallback(() => {
    vmPasswordTouchedRef.current = false
    setVmPasswordTouched(false)
  }, [])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleOpenCreate = useCallback(() => {
    // Prefer 'room' as the default create type (WiseCall's chosen default); fall back to
    // whatever the caller can create if they lack room-edit permission.
    const nextType = editableExtensionTypes.includes('room')
      ? 'room'
      : (editableExtensionTypes[0] || 'user')
    const base = emptyForm()
    setForm({
      ...base,
      type: nextType,
      name: nextType === 'room' ? 'Room' : '',
      assignedUserId: '',
    })
    resetVmPasswordTouched()
    setShowSecretInModal(false)
    setModalError(null)
    setAssignError(null)
    setIsCreating(true)
  }, [editableExtensionTypes, emptyForm, resetVmPasswordTouched])

  const handleOpenEdit = useCallback(async (ext: ExtensionOverview) => {
    resetVmPasswordTouched()
    setModalError(null)
    setForm({
      extensionId: ext.extensionId,
      type: ext.type || 'user',
      name: getEditDisplayName(ext),
      outboundCid: ext.outboundCid || '',
      secret: ext.extPassword || '',
      vmEnable: ext.vmEnabled !== false,
      vmPassword: ext.vmPassword || '',
      deviceIds: Array.isArray(ext.devices)
        ? (ext.devices || []).map((d) => String(d.deviceId)).filter(Boolean)
        : [],
      assignedUserId: ext.assignedUser?.userId ? String(ext.assignedUser.userId) : '',
      voicemailToEmail: ext.voicemailToEmail || '',
      webphoneEnabled: Boolean(ext.webphoneEnabled),
    })
    setShowSecretInModal(false)
    setAssignError(null)
    setEditTarget(ext)

    if (ext.vmEnabled !== false) {
      try {
        const url = buildApiUrl(
          `/api/v1/integrations/freepbx/extensions/${ext.extensionId}/voicemail-pin`,
          adminScope
        )
        const { data } = await apiClient.get(url)
        const pinRaw = String(data?.data?.vmPassword || '')
        const pin = pinRaw.replace(/\D/g, '')
        if (pin && !vmPasswordTouchedRef.current) {
          setForm((p) => ({ ...p, vmPassword: pin }))
        }
      } catch {
        // Ignore; leave vmPassword as-is.
      }
    }
  }, [resetVmPasswordTouched, adminScope])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
    setAssignError(null)
  }, [])

  const replaceExtensionDevices = useCallback(async (extensionId: string, deviceIds: string[]) => {
    const url = buildApiUrl(`/api/v1/integrations/freepbx/extensions/${extensionId}/devices`, adminScope)
    await apiClient.put(url, { deviceIds })
  }, [adminScope])

  const toggleDeviceId = useCallback((deviceId: string) => {
    setForm((p) => {
      const ids = Array.isArray(p.deviceIds) ? p.deviceIds.map(String) : []
      if (ids.includes(deviceId)) {
        return { ...p, deviceIds: ids.filter((x) => x !== deviceId) }
      }
      return { ...p, deviceIds: [...ids, deviceId] }
    })
  }, [])

  const openDeviceModal = useCallback(() => {
    setDeviceDraft({ mac: '', model: '' })
    setDeviceModalError(null)
    setShowDeviceModal(true)
  }, [])

  const createDeviceInline = useCallback(async () => {
    setDeviceModalError(null)
    const rawMac = deviceDraft.mac.replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (!rawMac || rawMac.length !== 12) {
      setDeviceModalError('MAC address must be exactly 12 hex characters.')
      return
    }
    setIsSavingDevice(true)
    try {
      const result: any = await createDeviceMutation.mutateAsync({
        mac: rawMac,
        model: deviceDraft.model.trim() || undefined,
      })
      const newId = String(result?.device?.id || '')
      if (newId) {
        setForm((p) => ({ ...p, deviceIds: Array.from(new Set([...(p.deviceIds || []), newId])) }))
      }
      setShowDeviceModal(false)
      setNotification({ type: 'success', message: `Device ${formatMac(rawMac)} created.` })
    } catch (e: any) {
      setDeviceModalError(apiErrorMessage(e, 'Failed to create device.'))
    } finally {
      setIsSavingDevice(false)
    }
  }, [deviceDraft, createDeviceMutation])

  const handleSave = useCallback(async () => {
    setModalError(null)
    setAssignError(null)

    const currentType = form.type || 'user'
    if (!canAccessExtensionType(currentType, 'edit')) {
      setModalError('You do not have permission to manage this extension type.')
      return
    }

    const selectedDeviceIds = Array.isArray(form.deviceIds) ? form.deviceIds.map(String).filter(Boolean) : []
    const selectedAssignedUserId = String(form.assignedUserId || '').trim()

    setIsSaving(true)
    try {
      if (isCreating) {
        if (!form.extensionId.trim()) {
          setModalError('Extension number is required.')
          setIsSaving(false)
          return
        }
        if (!/^\d+$/.test(form.extensionId.trim())) {
          setModalError('Extension number must be numeric.')
          setIsSaving(false)
          return
        }

        const createdExtensionId = form.extensionId.trim()
        const resolvedName = getEffectiveExtensionName(form, createdExtensionId)

        await createMutation.mutateAsync({
          extensionId: createdExtensionId,
          type: form.type,
          name: resolvedName,
          outboundCid: form.outboundCid.trim() || undefined,
          secret: form.secret || undefined,
          vmEnable: form.vmEnable,
          vmPassword: form.vmEnable ? form.vmPassword : undefined,
          webphoneEnabled: form.webphoneEnabled || undefined,
        })

        if (selectedDeviceIds.length) {
          await replaceExtensionDevices(createdExtensionId, selectedDeviceIds)
        }

        if (form.type === 'user' && selectedAssignedUserId) {
          await assignUserMutation.mutateAsync({ extensionId: createdExtensionId, userId: selectedAssignedUserId })
        }

        // Persist the WiseCall-only voicemail_to_email after create, only for non-user extensions.
        // User extensions always email the assigned user, so the column is left null on create.
        if (form.type !== 'user') {
          const newVmEmail = form.voicemailToEmail.trim()
          if (newVmEmail) {
            await updateMutation.mutateAsync({
              extensionId: createdExtensionId,
              voicemailToEmail: newVmEmail,
            })
          }
        }

        setNotification({ type: 'success', message: `Extension ${form.extensionId} created successfully.` })
      } else if (editTarget) {
        const updateParams: any = { extensionId: editTarget.extensionId }
        const typeChanged = form.type !== (editTarget.type || 'user')
        if (typeChanged) updateParams.type = form.type
        const resolvedName = getEffectiveExtensionName(form, editTarget.extensionId)
        if (typeChanged || resolvedName !== (editTarget.name || '')) updateParams.name = resolvedName
        if (form.outboundCid.trim() !== (editTarget.outboundCid || '')) updateParams.outboundCid = form.outboundCid.trim()
        if (form.secret && form.secret !== (editTarget.extPassword || '')) updateParams.secret = form.secret
        if (form.vmEnable !== (editTarget.vmEnabled !== false)) updateParams.vmEnable = form.vmEnable
        if (form.vmEnable && form.vmPassword) updateParams.vmPassword = form.vmPassword
        if (form.webphoneEnabled !== Boolean(editTarget.webphoneEnabled)) updateParams.webphoneEnabled = form.webphoneEnabled

        // voicemail_to_email is meaningful only for non-user extensions. For user extensions
        // always force the column to null so a stale value can never leak into the email pipeline
        // (e.g. after a department->user type change).
        const prevVmEmail = String(editTarget.voicemailToEmail || '').trim()
        if (form.type === 'user') {
          if (prevVmEmail) {
            updateParams.voicemailToEmail = null
          }
        } else {
          const nextVmEmail = form.voicemailToEmail.trim()
          if (nextVmEmail !== prevVmEmail) {
            updateParams.voicemailToEmail = nextVmEmail || null
          }
        }

        const hasExtChanges = Object.keys(updateParams).length > 1
        if (hasExtChanges) {
          await updateMutation.mutateAsync(updateParams)
        }

        const existingAssignedUserId = editTarget.assignedUser?.userId ? String(editTarget.assignedUser.userId) : ''
        if (form.type === 'user' && selectedAssignedUserId !== existingAssignedUserId) {
          if (selectedAssignedUserId) {
            await assignUserMutation.mutateAsync({ extensionId: editTarget.extensionId, userId: selectedAssignedUserId })
          } else if (existingAssignedUserId) {
            await unassignUserMutation.mutateAsync({ extensionId: editTarget.extensionId, userId: existingAssignedUserId })
          }
        }

        setNotification({ type: 'success', message: `Extension ${editTarget.extensionId} updated.` })
      }

      handleCloseModal()
    } catch (e: any) {
      const msg = apiErrorMessage(e, 'Failed to save extension.')
      setModalError(msg)
      setAssignError(msg)
    } finally {
      setIsSaving(false)
    }
  }, [
    form,
    isCreating,
    editTarget,
    createMutation,
    updateMutation,
    replaceExtensionDevices,
    assignUserMutation,
    unassignUserMutation,
    canAccessExtensionType,
    getEffectiveExtensionName,
    handleCloseModal,
  ])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.extensionId)
      setDeleteTarget(null)
      setNotification({
        type: 'success',
        message: `Extension ${deleteTarget.extensionId} deleted.`,
      })
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to delete.'
      setNotification({ type: 'error', message: msg })
    }
  }, [deleteTarget, deleteMutation])

  const toggleBulkSelect = useCallback((extId: string) => {
    if (!bulkSelectableExtensionIds.has(extId)) return
    setSelectedExtIds((prev) => {
      const next = new Set(prev)
      if (next.has(extId)) next.delete(extId)
      else next.add(extId)
      return next
    })
  }, [bulkSelectableExtensionIds])

  const selectAllBulk = useCallback(() => {
    setSelectedExtIds(new Set(bulkSelectableExtensions.map((e) => e.extensionId)))
  }, [bulkSelectableExtensions])

  const selectNoneBulk = useCallback(() => {
    setSelectedExtIds(new Set())
  }, [])

  const handleBulkDelete = useCallback(async () => {
    const ids = Array.from(selectedExtIds).filter((id) => deletableVisibleExtensionIds.has(id))
    if (ids.length === 0) return
    try {
      const result = await bulkDeleteMutation.mutateAsync(ids)
      setShowBulkDeleteConfirm(false)
      setSelectedExtIds(new Set())
      setBulkEditMode(false)
      setNotification({
        type: 'success',
        message: `${result.deleted ?? ids.length} extension${(result.deleted ?? ids.length) !== 1 ? 's' : ''} deleted.`,
      })
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to delete extensions.'
      setNotification({ type: 'error', message: msg })
    }
  }, [selectedExtIds, bulkDeleteMutation, deletableVisibleExtensionIds])

  const openBulkTypeModal = useCallback(() => {
    const firstAllowed = bulkTypeTargets[0]
    if (!firstAllowed) return
    setBulkTypeChoice(firstAllowed)
    setShowBulkTypeModal(true)
  }, [bulkTypeTargets])

  const handleBulkChangeType = useCallback(async () => {
    const ids = Array.from(selectedExtIds).filter((id) => typeChangeableVisibleExtensionIds.has(id))
    if (ids.length === 0) return
    try {
      const result = await bulkUpdateTypeMutation.mutateAsync({ extensionIds: ids, type: bulkTypeChoice })
      setShowBulkTypeModal(false)
      setSelectedExtIds(new Set())
      setBulkEditMode(false)
      const label = TYPE_LABELS[bulkTypeChoice] || bulkTypeChoice
      const skippedCount = Array.isArray(result?.skipped) ? result.skipped.length : 0
      const skippedNote = skippedCount > 0 ? ` (${skippedCount} skipped)` : ''
      setNotification({
        type: 'success',
        message: `${result.updated} extension${result.updated !== 1 ? 's' : ''} changed to ${label}${skippedNote}.`,
      })
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to change extension type.'
      setNotification({ type: 'error', message: msg })
    }
  }, [selectedExtIds, typeChangeableVisibleExtensionIds, bulkUpdateTypeMutation, bulkTypeChoice])

  const exitBulkEdit = useCallback(() => {
    setBulkEditMode(false)
    setSelectedExtIds(new Set())
    setShowBulkDeleteConfirm(false)
    setShowBulkTypeModal(false)
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    setSelectedExtIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => bulkSelectableExtensionIds.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [bulkSelectableExtensionIds])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) {
      router.replace('/home')
    }
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load extensions.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Extensions</h1>
            <p className="page-subtitle">
              {extData ? `${visibleExtensions.length} extension${visibleExtensions.length !== 1 ? 's' : ''}` : ''}
              {bulkSelectableExtensions.length > 0 && !bulkEditMode && (
                <>
                  {' \u00b7 '}
                  <button
                    type="button"
                    className="sub-text-link"
                    onClick={() => setBulkEditMode(true)}
                  >
                    Bulk edit
                  </button>
                </>
              )}
              {bulkEditMode && bulkSelectableExtensions.length > 0 && (
                <>
                  {' \u00b7 '}
                  <button
                    type="button"
                    className="sub-text-link"
                    onClick={selectedExtIds.size === bulkSelectableExtensions.length ? selectNoneBulk : selectAllBulk}
                  >
                    {selectedExtIds.size === bulkSelectableExtensions.length ? 'Select none' : 'Select all'}
                  </button>
                  {' \u00b7 '}
                  <span className="sub-text-muted">
                    {selectedExtIds.size} of {bulkSelectableExtensions.length} selected
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="header-actions">
            {bulkEditMode ? (
              <>
                <button className="ghost-btn" onClick={exitBulkEdit}>
                  Cancel
                </button>
                {typeChangeableVisibleExtensions.length > 0 && bulkTypeTargets.length > 0 && (
                  <button
                    className="ghost-btn"
                    onClick={openBulkTypeModal}
                    disabled={
                      Array.from(selectedExtIds).filter((id) => typeChangeableVisibleExtensionIds.has(id)).length === 0 ||
                      bulkUpdateTypeMutation.isPending
                    }
                  >
                    Change Type
                  </button>
                )}
                {deletableVisibleExtensions.length > 0 && (
                  <button
                    className="ghost-btn"
                    onClick={() => setShowBulkDeleteConfirm(true)}
                    disabled={
                      Array.from(selectedExtIds).filter((id) => deletableVisibleExtensionIds.has(id)).length === 0 ||
                      bulkDeleteMutation.isPending
                    }
                  >
                    Delete
                  </button>
                )}
              </>
            ) : (
              editableExtensionTypes.length > 0 && (
                <button className="primary-btn" onClick={handleOpenCreate}>
                  New
                </button>
              )
            )}
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>
            {notification.message}
          </div>
        )}

        {errorMsg && (
          <div className="notification error">
            {errorMsg}
          </div>
        )}


        {isLoading && !extData ? (
          <div className="loading-state">Loading extensions...</div>
        ) : visibleExtensions.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No extensions available.</p>
            <p className="empty-hint">This account has no extension cards available for your current permissions.</p>
          </div>
        ) : (
          <div className="table-stack">
            {groupedExtensions.map(({ key, items }) => (
              <div key={key} className="table-wrap">
                <table className="ext-table">
                  <ExtensionsTableColGroup bulkEditMode={bulkEditMode} showIpColumn={showIpColumn} />
                  <thead>
                    <tr>
                      {bulkEditMode && (
                        <th style={{ width: 44, textAlign: 'center' }}>
                          <button
                            type="button"
                            className={`icon-action bulk-check ${selectedExtIds.size === bulkSelectableExtensions.length && bulkSelectableExtensions.length > 0 ? 'bulk-check-selected' : ''}`}
                            onClick={selectedExtIds.size === bulkSelectableExtensions.length ? selectNoneBulk : selectAllBulk}
                            title={selectedExtIds.size === bulkSelectableExtensions.length ? 'Select none' : 'Select all'}
                          >
                            {selectedExtIds.size === bulkSelectableExtensions.length && bulkSelectableExtensions.length > 0 ? (
                              <CheckSquare2 size={15} />
                            ) : (
                              <Square size={15} />
                            )}
                          </button>
                        </th>
                      )}
                      <th>Extension</th>
                      <th>Type</th>
                      <th>Display Name</th>
                      <th>Assigned User</th>
                      <th>VM to Email</th>
                      <th>Outbound CID</th>
                      <th>Device</th>
                      {showIpColumn && <th>IP</th>}
                      <th>Last Provision</th>
                      <th>Status</th>
                      {!bulkEditMode && <th style={{ textAlign: 'center' }}>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((ext) => {
                      const canEditThisType = canEdit && canAccessExtensionType(ext.type || 'user', 'edit')
                      const canDeleteThisType = canDelete && canAccessExtensionType(ext.type || 'user', 'delete')
                      const ips = Array.isArray(ext.ips) ? ext.ips : []
                      const ipText = formatIps(ips)
                      const lpText = formatProvision(ext.lastProvision)
                      const s = ext.status === 'online' ? 'online' : 'offline'
                      const devs = Array.isArray(ext.devices) ? ext.devices : []
                      const devLabel = (d: any) => {
                        const label = String(d?.label || '').trim()
                        const makeModel = [d?.make, d?.model].filter(Boolean).join(' ').trim()
                        if (label) return [label, d?.model].filter(Boolean).join(' ').trim()
                        return makeModel || '\u2014'
                      }
                      const devTitle = devs.map(devLabel).filter(Boolean).join(', ')
                      const devText = (() => {
                        if (!devs.length) return '\u2014'
                        const parts = devs.map(devLabel).filter(Boolean)
                        if (parts.length <= 2) return parts.join(', ')
                        return `${parts.slice(0, 2).join(', ')} +${parts.length - 2}`
                      })()
                      const isSelected = selectedExtIds.has(ext.extensionId)
                      return (
                        <tr key={ext.extensionId} className={isSelected ? 'row-selected' : ''}>
                          {bulkEditMode && (
                            <td style={{ textAlign: 'center', verticalAlign: 'middle' }}>
                              {bulkSelectableExtensionIds.has(ext.extensionId) ? (
                                <button
                                  type="button"
                                  className={`icon-action bulk-check ${isSelected ? 'bulk-check-selected' : ''}`}
                                  onClick={() => toggleBulkSelect(ext.extensionId)}
                                  title={isSelected ? 'Deselect' : 'Select'}
                                >
                                  {isSelected ? <CheckSquare2 size={15} /> : <Square size={15} />}
                                </button>
                              ) : (
                                <span className="bulk-check-spacer" />
                              )}
                            </td>
                          )}
                          <td className="ext-number">{ext.extensionId}</td>
                          <td className="type-cell">{TYPE_LABELS[ext.type] || TYPE_LABELS.user}</td>
                          <td className="text-cell">{ext.name || '\u2014'}</td>
                          <td className="assigned-cell">
                            {(() => {
                              const assignedUser = ext.assignedUser
                              if (!assignedUser) return '\u2014'
                              const name = [assignedUser.firstName, assignedUser.lastName].filter(Boolean).join(' ').trim()
                              return name || assignedUser.email || 'Unknown'
                            })()}
                          </td>
                          <td className="text-cell">
                            {(() => {
                              // For user extensions, voicemail emails route to the assigned user's address.
                              // For non-user extensions, the per-extension voicemail_to_email is the destination.
                              const isUserType = (ext.type || 'user') === 'user'
                              const email = isUserType
                                ? (ext.assignedUser?.email || '')
                                : (ext.voicemailToEmail || '')
                              return email ? <span title={email}>{email}</span> : '\u2014'
                            })()}
                          </td>
                          <td className="text-cell">{ext.outboundCid || '\u2014'}</td>
                          <td className="device-cell" title={devTitle}>{devText}</td>
                          {showIpColumn && <td className="ip-cell" title={ips.join(', ')}>{ipText || '\u2014'}</td>}
                          <td className="provision-cell" title={lpText}>{lpText || '\u2014'}</td>
                          <td className="status-cell">
                            <span className={`status-badge ${s === 'online' ? 'status-online' : 'status-offline'}`}>
                              {s === 'online' ? 'Online' : 'Offline'}
                            </span>
                            {ext.webphoneRegistered && (
                              <span className="webphone-online-icon" title="Webphone online">
                                <Globe size={13} strokeWidth={2} />
                              </span>
                            )}
                          </td>
                          {!bulkEditMode && (
                            <td>
                              <div className="actions-cell">
                                {canEditThisType && (
                                  <button
                                    className="icon-action"
                                    onClick={() => handleOpenEdit(ext)}
                                    title="Edit extension"
                                  >
                                    <PenSquare size={13} />
                                  </button>
                                )}
                                {canDeleteThisType && (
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
                          )}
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

      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">
              {isCreating ? 'New Extension' : `Edit Extension ${editTarget?.extensionId}`}
            </h2>

            {modalError && (
              <div className="notification error" style={{ marginBottom: 12 }}>
                {modalError}
              </div>
            )}

            {isCreating && (
              <div className="modal-field">
                <label>Extension Number *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="text-input"
                  placeholder="e.g. 200"
                  value={form.extensionId}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '')
                    setForm((p) => ({ ...p, extensionId: v }))
                  }}
                  autoFocus
                />
              </div>
            )}

            <div className="modal-field">
              <label>Type</label>
              <select
                className="text-input"
                value={form.type}
                onChange={(e) => handleTypeChange(e.target.value)}
                autoFocus={!isCreating}
              >
                {editableExtensionTypes.map((t) => (
                  <option key={t} value={t}>{TYPE_LABELS[t]}</option>
                ))}
              </select>
            </div>

            {form.type === 'user' && (
              <div className="modal-field">
                <label>Assigned User</label>
                {assignError && (
                  <div className="notification error" style={{ marginBottom: 8 }}>{assignError}</div>
                )}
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
                  value={form.name}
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
              <label>Password</label>
              <div className="password-row">
                <div className="password-input-wrap">
                  <input
                    type={showSecretInModal ? 'text' : 'password'}
                    className="text-input password-input"
                    value={form.secret}
                    onChange={(e) => setForm((p) => ({ ...p, secret: e.target.value }))}
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    type="button"
                    className="eye-toggle"
                    onClick={() => setShowSecretInModal((p) => !p)}
                    title={showSecretInModal ? 'Hide password' : 'Show password'}
                  >
                    {showSecretInModal ? <EyeOff size={16} /> : <Eye size={16} />}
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

            <div
              className="modal-field check-row"
              onClick={() => setForm((p) => ({ ...p, vmEnable: !p.vmEnable }))}
            >
              <button
                type="button"
                className={`icon-action bulk-check ${form.vmEnable ? 'bulk-check-selected' : ''}`}
              >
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
                  placeholder="Numeric PIN"
                  value={form.vmPassword}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '')
                    vmPasswordTouchedRef.current = true
                    if (!vmPasswordTouched) setVmPasswordTouched(true)
                    setForm((p) => ({ ...p, vmPassword: v }))
                  }}
                />
              </div>
            )}

            {Boolean(accountSettings?.freepbxSettings?.webphone_enabled) && (
              <>
                <div
                  className="modal-field check-row"
                  onClick={() => setForm((p) => ({ ...p, webphoneEnabled: !p.webphoneEnabled }))}
                >
                  <button
                    type="button"
                    className={`icon-action bulk-check ${form.webphoneEnabled ? 'bulk-check-selected' : ''}`}
                  >
                    {form.webphoneEnabled ? <CheckSquare2 size={15} /> : <Square size={15} />}
                  </button>
                  <span>Enable Webphone</span>
                </div>
                {form.webphoneEnabled && editTarget?.webphoneEnabled && editTarget?.webphoneWebrtcExt && (
                  <div className="modal-field">
                    <span className="field-hint">
                      WebRTC extension {editTarget.webphoneWebrtcExt}
                      {editTarget.webphoneStatus ? ` — ${editTarget.webphoneStatus}` : ''}.
                      The assigned user can launch it from their dashboard.
                    </span>
                  </div>
                )}
              </>
            )}

            {(() => {
              const isUserType = (form.type || 'user') === 'user'
              if (isUserType) {
                // For user extensions, voicemail emails always go to the assigned user's address.
                // The field is read-only and previews that destination so admins can see where VMs will be delivered.
                const assignedUser = assignableUsers.find((u) => u.id === form.assignedUserId) || null
                const previewEmail = assignedUser?.email || ''
                return (
                  <div className="modal-field">
                    <label>Voicemail to email</label>
                    <input
                      type="email"
                      className="text-input"
                      value={previewEmail}
                      placeholder="Assign a user to set the destination"
                      disabled
                    />
                    <span className="field-hint">
                      User extensions automatically email voicemails to the assigned user&apos;s address.
                    </span>
                  </div>
                )
              }
              return (
                <div className="modal-field">
                  <label>Voicemail to email</label>
                  <input
                    type="email"
                    className="text-input"
                    placeholder="name@example.com"
                    value={form.voicemailToEmail}
                    onChange={(e) => setForm((p) => ({ ...p, voicemailToEmail: e.target.value }))}
                  />
                  <span className="field-hint">
                    Optional. When voicemail-to-email is enabled for the account, voicemails received at this
                    extension are sent here. Leave blank to disable for this extension.
                  </span>
                </div>
              )
            })()}

            <div className="section-divider">
              <span>Devices</span>
            </div>

            <div className="modal-field">
              {(() => {
                const devs = editTarget?.devices || []
                if (!devs.length) return <span className="device-none">No devices assigned</span>
                return (
                  <div className="device-readonly-list">
                    {devs.map((d: any) => {
                      const name = [d?.make, d?.model].filter(Boolean).join(' ') || 'Device'
                      const mac = d?.mac ? formatMac(String(d.mac)) : ''
                      return (
                        <div key={d.deviceId} className="device-readonly-item">
                          {name}{mac ? ` (${mac})` : ''}
                        </div>
                      )
                    })}
                  </div>
                )
              })()}
              <span className="field-hint">Manage device assignments from the Devices page.</span>
            </div>

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>
                Cancel
              </button>
              {canEdit && (
                <button
                  className="primary-btn"
                  onClick={handleSave}
                  disabled={isSaving}
                >
                  {isSaving ? 'Saving...' : (isCreating ? 'Create Extension' : 'Save Changes')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showDeviceModal && (
        <div className="modal-overlay" onClick={() => setShowDeviceModal(false)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">New Device</h2>
            {deviceModalError && (
              <div className="notification error" style={{ marginBottom: 12 }}>
                {deviceModalError}
              </div>
            )}
            <div className="modal-field">
              <label>MAC Address *</label>
              <input
                type="text"
                className="text-input mono-input"
                placeholder="AA:BB:CC:DD:EE:FF"
                value={deviceDraft.mac}
                onChange={(e) => setDeviceDraft((p) => ({ ...p, mac: autoFormatMac(e.target.value) }))}
                autoFocus
              />
            </div>
            <div className="modal-field">
              <label>Model</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. Yealink SIP-T54W"
                value={deviceDraft.model}
                onChange={(e) => setDeviceDraft((p) => ({ ...p, model: e.target.value }))}
              />
            </div>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setShowDeviceModal(false)}>
                Cancel
              </button>
              <button className="primary-btn" onClick={createDeviceInline} disabled={isSavingDevice}>
                {isSavingDevice ? 'Saving...' : 'Create Device'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (() => {
        return (
          <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
            <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
              <h2 className="modal-title">
                Delete Extension
              </h2>
              <p className="modal-body">
                <>Are you sure you want to delete extension <strong>{deleteTarget.extensionId}</strong>
                  {deleteTarget.name ? ` (${deleteTarget.name})` : ''}? This cannot be undone.</>
              </p>
              <div className="modal-actions">
                <button className="ghost-btn" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </button>
                <button
                  className="delete-btn-confirm"
                  onClick={handleDelete}
                  disabled={deleteMutation.isPending}
                >
                  {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {showBulkDeleteConfirm && (
        <div className="modal-overlay" onClick={() => setShowBulkDeleteConfirm(false)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Extensions</h2>
            <p className="modal-body">
              Are you sure you want to delete <strong>{selectedExtIds.size}</strong> extension{selectedExtIds.size !== 1 ? 's' : ''}? This cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setShowBulkDeleteConfirm(false)}>
                Cancel
              </button>
              <button
                className="delete-btn-confirm"
                onClick={handleBulkDelete}
                disabled={bulkDeleteMutation.isPending}
              >
                {bulkDeleteMutation.isPending ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showBulkTypeModal && (() => {
        const eligibleIds = Array.from(selectedExtIds).filter((id) => typeChangeableVisibleExtensionIds.has(id))
        const skippedCount = selectedExtIds.size - eligibleIds.length
        return (
          <div className="modal-overlay" onClick={() => setShowBulkTypeModal(false)}>
            <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
              <h2 className="modal-title">Change Extension Type</h2>
              <p className="modal-body">
                Set type for <strong>{eligibleIds.length}</strong> extension{eligibleIds.length !== 1 ? 's' : ''}.
                Display names will not be changed.
                {skippedCount > 0 && (
                  <>
                    {' '}
                    <span className="sub-text-muted">
                      ({skippedCount} not editable, will be skipped.)
                    </span>
                  </>
                )}
              </p>
              <div className="form-group" style={{ marginTop: 12 }}>
                <label className="form-label">Type</label>
                <select
                  className="form-input"
                  value={bulkTypeChoice}
                  onChange={(e) => setBulkTypeChoice(e.target.value as 'room' | 'department' | 'common_area')}
                >
                  {bulkTypeTargets.map((t) => (
                    <option key={t} value={t}>{TYPE_LABELS[t]}</option>
                  ))}
                </select>
                <p className="card-hint" style={{ marginTop: 6 }}>
                  To assign a specific user, edit each extension individually.
                </p>
              </div>
              <div className="modal-actions">
                <button className="ghost-btn" onClick={() => setShowBulkTypeModal(false)}>
                  Cancel
                </button>
                <button
                  className="primary-btn"
                  onClick={handleBulkChangeType}
                  disabled={eligibleIds.length === 0 || bulkUpdateTypeMutation.isPending}
                >
                  {bulkUpdateTypeMutation.isPending ? 'Saving...' : 'Change Type'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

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
        .sub-text-link {
          background: none;
          border: none;
          padding: 0;
          font-size: 13px;
          color: #787774;
          cursor: pointer;
          text-decoration: underline;
          font-family: inherit;
        }
        .sub-text-link:hover {
          color: #37352f;
        }
        .sub-text-muted {
          font-size: 13px;
          color: #787774;
        }
        .bulk-check {
          padding: 4px;
          color: #787774;
        }
        .bulk-check:hover {
          color: var(--app-accent);
        }
        .bulk-check.bulk-check-selected {
          color: var(--app-accent);
        }
        .bulk-check-spacer {
          display: inline-block;
          width: 24px;
          height: 24px;
        }
        .check-row {
          display: flex;
          align-items: center;
          gap: 4px;
          cursor: pointer;
          font-size: 13px;
        }
        .row-selected {
          background: #f0f4ff;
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
        .empty-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
        }
        .empty-state p {
          margin: 0 0 6px;
          font-size: 14px;
        }
        .empty-hint {
          font-size: 13px;
          color: #a5a5a0;
        }
        .table-stack {
          display: flex;
          flex-direction: column;
          gap: 16px;
        }
        .table-wrap {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow-x: hidden;
          overflow-y: visible;
        }
        .ext-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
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
        .ext-number {
          font-weight: 600;
          font-variant-numeric: tabular-nums;
        }
        .text-cell {
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .password-row {
          display: flex;
          gap: 8px;
        }
        .password-input-wrap {
          flex: 1;
          position: relative;
        }
        .password-input {
          padding-right: 36px !important;
        }
        .eye-toggle {
          position: absolute;
          right: 8px;
          top: 50%;
          transform: translateY(-50%);
          background: none;
          border: none;
          cursor: pointer;
          padding: 4px;
          color: #787774;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 4px;
        }
        .eye-toggle:hover {
          color: #37352f;
          background: #f0f0ee;
        }
        .type-cell {
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .input-disabled {
          background: #f7f6f3 !important;
          color: #a5a5a0 !important;
          cursor: not-allowed;
        }
        .assigned-cell {
          font-size: 12px;
          white-space: nowrap;
          max-width: 200px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .device-cell {
          font-size: 12px;
          white-space: nowrap;
          max-width: 260px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .ip-cell {
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .provision-cell {
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .status-cell {
          white-space: nowrap;
        }
        .webphone-online-icon {
          display: inline-flex;
          align-items: center;
          margin-left: 6px;
          color: var(--app-accent);
          vertical-align: middle;
        }
        .status-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 400;
          letter-spacing: 0;
          white-space: nowrap;
          line-height: 1.4;
          border: none;
        }
        .status-badge.status-online {
          background-color: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .status-badge.status-offline {
          background-color: rgba(55, 53, 47, 0.09);
          color: #37352f;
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
        .icon-action:disabled {
          opacity: 0.35;
          cursor: not-allowed;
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
        .mono-input {
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
        }
        .field-hint {
          display: block;
          font-size: 11px;
          color: #a5a5a0;
          margin-top: 4px;
        }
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
        }
        .section-divider::before,
        .section-divider::after {
          content: '';
          flex: 1;
          height: 1px;
          background: #e9e9e7;
        }
        .device-readonly-list {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .device-readonly-item {
          font-size: 13px;
          color: #37352f;
          padding: 2px 0;
        }
        .device-none {
          font-size: 13px;
          color: #a5a5a0;
        }
        .user-email-hint {
          font-size: 11px;
          color: #787774;
          margin-left: 6px;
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
      `}</style>
    </DashboardLayout>
  )
}
