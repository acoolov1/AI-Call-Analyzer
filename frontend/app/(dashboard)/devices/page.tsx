'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useSelectedUser } from '@/hooks/use-selected-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAdminSites } from '@/hooks/use-admin-sites'
import { useAccountSites } from '@/hooks/use-account-management'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { getDeviceTypePermissionKey } from '@/lib/permission-definitions'
import {
  useDevicesList,
  useCreateDevice,
  useUpdateDevice,
  useDeleteDevice,
  downloadDeviceConfig,
  type Device,
  type LineKeyConfig,
  type AtaPort,
} from '@/hooks/use-devices'
import { Download, Eye, EyeOff, PenSquare, Trash } from 'lucide-react'

const DEVICE_MAKES: Record<string, { value: string; label: string }[]> = {
  phone: [{ value: 'Yealink', label: 'Yealink' }],
  ata: [{ value: 'Audiocodes', label: 'Audiocodes' }, { value: 'Adtran', label: 'Adtran' }],
}

const DEVICE_MODELS: Record<string, string[]> = {
  Yealink: ['T48S', 'T46S', 'T41S'],
  Audiocodes: ['MP-124'],
  Adtran: ['924e'],
}

const ATA_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: 'user', label: 'User' },
  { value: 'department', label: 'Department' },
  { value: 'room', label: 'Room' },
  { value: 'common_area', label: 'Common Area' },
]

function defaultAtaPorts(): AtaPort[] {
  return Array.from({ length: 24 }, (_, i) => ({
    port: i + 1,
    ext_number: '',
    type: 'room',
    password: '',
    name: 'Room',
    notes: '',
  }))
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

function formatAssignedExtensionLabel(extNumber: string, extName?: string | null) {
  const num = String(extNumber || '').trim()
  const name = String(extName || '').trim()
  if (!name || name === num) return num || '\u2014'
  return `${num} ${name}`
}

const DEFAULT_LINE_KEYS: LineKeyConfig[] = [
  { type: 'line', account: 1 },
  { type: 'line', account: 1 },
  ...Array.from({ length: 14 }, () => ({ type: 'disabled' as const })),
]

interface DeviceForm {
  siteId: string
  type: 'phone' | 'ata'
  make: string
  label: string
  model: string
  mac: string
  login: string
  sipDomain: string
  sipPort: string
  transportType: number | null
  autoDialPorts: string
  webPassword: string
  assignedExtensions: string[]
  lineKeys: LineKeyConfig[]
  ataPorts: AtaPort[]
}

interface PbxExtensionOption {
  extensionId: string
  name?: string | null
  extPassword?: string
}

const DEVICE_TYPES = ['phone', 'ata'] as const
const DEVICE_TYPE_LABELS: Record<(typeof DEVICE_TYPES)[number], string> = {
  phone: 'Phone',
  ata: 'ATA',
}

function DevicesTableColGroup({
  showClientNetworkColumns,
  showActionsColumn,
}: {
  showClientNetworkColumns: boolean
  showActionsColumn: boolean
}) {
  return (
    <colgroup>
      {showClientNetworkColumns ? (
        <>
          <col style={{ width: '8%' }} />
          <col style={{ width: '14%' }} />
          <col style={{ width: '12%' }} />
          <col style={{ width: '10%' }} />
          <col style={{ width: '12%' }} />
          <col style={{ width: '12%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: '8%' }} />
          {showActionsColumn && <col style={{ width: '8%' }} />}
        </>
      ) : (
        showActionsColumn ? (
          <>
            <col style={{ width: '9%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '15%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '10%' }} />
          </>
        ) : (
          <>
            <col style={{ width: '9%' }} />
            <col style={{ width: '15%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '24%' }} />
          </>
        )
      )}
    </colgroup>
  )
}

export default function DevicesPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const adminScope = { userId: selectedUserId, accountId: selectedAccountId }
  const { data: platform } = useResolvedPbxPlatform()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isPlatformAdmin = isSuperAdmin(currentUser)
  const isAllowed = isPlatformAdmin || hasPermission(myPermissions, 'devices.view')
  const canEdit = hasPermission(myPermissions, 'devices.edit')
  const canDelete = hasPermission(myPermissions, 'devices.delete')
  const canViewExtensions = isPlatformAdmin || hasPermission(myPermissions, 'extensions.view')
  const showClientNetworkColumns = isPlatformAdmin
  const showDownloadAction = isPlatformAdmin
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const { data: accountSettings } = useAccountSettings(effectiveAccountId)
  const { data: selectedUser } = useSelectedUser()
  const globalProvision = accountSettings?.provisionSettings
  const siteAccountId = effectiveAccountId
  const { data: adminSites = [] } = useAdminSites(siteAccountId, {
    enabled: isAllowed && !!siteAccountId && isPlatformAdmin,
  })
  const { data: accountSites = [] } = useAccountSites(siteAccountId, {
    enabled: isAllowed && !!siteAccountId && !isPlatformAdmin,
  })
  const sites = isPlatformAdmin ? adminSites : accountSites

  const globalSipPort = globalProvision?.defaultSipPort || 5060
  const globalTransport = (globalProvision?.defaultTransport ?? 0) as number
  const globalTransportLabel = globalTransport === 2 ? 'TLS' : globalTransport === 1 ? 'TCP' : 'UDP'

  const { data, isLoading, error } = useDevicesList()
  const createMutation = useCreateDevice()
  const updateMutation = useUpdateDevice()
  const deleteMutation = useDeleteDevice()

  const hasScopedPermission = useCallback(
      (permissionKey: string) => isPlatformAdmin || hasPermission(myPermissions, permissionKey),
    [isPlatformAdmin, myPermissions]
  )
  const canAccessDeviceType = useCallback(
    (deviceType: 'phone' | 'ata', action: 'view' | 'edit' | 'delete') =>
      hasScopedPermission(getDeviceTypePermissionKey(deviceType, action)),
    [hasScopedPermission]
  )
  const devices = useMemo(
    () =>
      ((data?.devices || []) as Device[]).slice().sort((a, b) => {
        const aMac = formatMac(a.mac || '')
        const bMac = formatMac(b.mac || '')
        return aMac.localeCompare(bMac, undefined, { numeric: true })
      }),
    [data?.devices]
  )
  const visibleDevices = useMemo(
    () => devices.filter((device) => canAccessDeviceType(device.type === 'ata' ? 'ata' : 'phone', 'view')),
    [devices, canAccessDeviceType]
  )
  const groupedDevices = useMemo(
    () =>
      DEVICE_TYPES
        .map((type) => ({
          type,
          items: visibleDevices.filter((device) => (device.type === 'ata' ? 'ata' : 'phone') === type),
        }))
        .filter((group) => group.items.length > 0),
    [visibleDevices]
  )
  const editableDeviceTypes = useMemo(
    () => DEVICE_TYPES.filter((type) => canEdit && canAccessDeviceType(type, 'edit')),
    [canEdit, canAccessDeviceType]
  )
  const showActionsColumn = showDownloadAction || canEdit || canDelete

  const [editTarget, setEditTarget] = useState<Device | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const emptyForm = useCallback((): DeviceForm => ({
    siteId: '',
    type: 'phone',
    make: 'Yealink',
    label: '',
    model: DEVICE_MODELS['Yealink'][0],
    mac: '',
    login: '',
    sipDomain: '',
    sipPort: '',
    transportType: null,
    autoDialPorts: '',
    webPassword: '',
    assignedExtensions: [],
    lineKeys: DEFAULT_LINE_KEYS.map((k) => ({ ...k })),
    ataPorts: defaultAtaPorts(),
  }), [])

  const [form, setForm] = useState<DeviceForm>(emptyForm())
  const showModal = isCreating || editTarget !== null
  const [selectedExtToAdd, setSelectedExtToAdd] = useState<string>('')
  const [selectedAssignedIdx, setSelectedAssignedIdx] = useState<number>(-1)
  const [visibleAtaPwPorts, setVisibleAtaPwPorts] = useState<Set<number>>(new Set())
  const [ataExtBulk, setAtaExtBulk] = useState<string>('')
  const [ataFillPw, setAtaFillPw] = useState<string>('')
  const [ataExtMode, setAtaExtMode] = useState<'create' | 'existing'>('create')

  const activeAccount = selectedAssignedIdx >= 0 ? (selectedAssignedIdx + 1) : null
  const defaultDeviceSiteId = useMemo(() => {
    const selectedSiteId = String(selectedUser?.siteId || '').trim()
    if (selectedSiteId && sites.some((site) => site.id === selectedSiteId)) {
      return selectedSiteId
    }
    return sites.find((site) => site.isPrimary)?.id || sites[0]?.id || ''
  }, [selectedUser, sites])
  const siteNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const site of sites) {
      map.set(site.id, site.name)
    }
    return map
  }, [sites])

  const { data: pbxExtData } = useQuery<{ extensions: PbxExtensionOption[] }>({
    queryKey: ['pbx-extensions-list', platform || 'freepbx', selectedUserId || null, selectedAccountId || null],
    queryFn: async () => {
      // Asterisk accounts assign from the Asterisk extensions list; FreePBX from GraphQL.
      if (platform === 'asterisk') {
        const url = buildApiUrl('/api/v1/integrations/asterisk/extensions', adminScope)
        const { data } = await apiClient.get(url)
        const list = (data?.data?.extensions || []).map((e: any) => ({
          extensionId: String(e.extension ?? '').trim(),
          name: e.displayName ?? null,
        }))
        return { extensions: list }
      }
      const url = buildApiUrl('/api/v1/integrations/freepbx/extensions/list', adminScope)
      const { data } = await apiClient.get(url)
      const list = data?.data?.extensions || []
      return { extensions: list }
    },
    enabled: Boolean(showModal && isAllowed && canViewExtensions),
    retry: 1,
    refetchOnWindowFocus: false,
  })

  const pbxExtMap = useMemo(() => {
    const map = new Map<string, PbxExtensionOption>()
    for (const e of (pbxExtData?.extensions || [])) {
      const id = String(e.extensionId || '').trim()
      if (id) map.set(id, e)
    }
    return map
  }, [pbxExtData])

  const takenByOtherDevices = useMemo(() => {
    const map = new Map<string, { port: number | null; label: string; isAta: boolean }>()
    for (const d of devices) {
      if (editTarget && d.id === editTarget.id) continue
      if (d.type === 'ata') {
        for (const ap of (d.ataPorts || [])) {
          const num = String(ap.ext_number || '').trim()
          if (num) map.set(num, { port: ap.port, label: d.label || d.mac, isAta: true })
        }
      } else {
        const list = Array.isArray(d.assignments)
          ? d.assignments.map((a) => a.extNumber)
          : (d.assignedExtensions || [])
        for (const ext of list) {
          const num = String(ext || '').trim()
          if (num && !map.has(num)) map.set(num, { port: null, label: d.label || d.mac, isAta: false })
        }
      }
    }
    return map
  }, [devices, editTarget])

  const availableExtensionOptions = useMemo(() => {
    const taken = new Set((form.assignedExtensions || []).map(String))
    const list = (pbxExtData?.extensions || [])
      .map((e) => ({
        extensionId: String(e.extensionId || '').trim(),
        name: e.name ?? null,
      }))
      .filter((e) => /^\d+$/.test(e.extensionId))
      .filter((e) => !taken.has(e.extensionId))
      .sort((a, b) => Number(a.extensionId) - Number(b.extensionId))
    return list
  }, [pbxExtData, form.assignedExtensions])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) {
      router.replace('/home')
    }
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  const handleOpenCreate = useCallback(() => {
    const nextType = editableDeviceTypes[0] || 'phone'
    const makes = DEVICE_MAKES[nextType] || []
    const firstMake = makes[0]?.value || ''
    const models = DEVICE_MODELS[firstMake] || []
    setForm({
      ...emptyForm(),
      siteId: defaultDeviceSiteId,
      type: nextType,
      make: firstMake,
      model: models[0] || '',
    })
    setSelectedExtToAdd('')
    setSelectedAssignedIdx(-1)
    setVisibleAtaPwPorts(new Set())
    setAtaExtBulk('')
    setAtaFillPw('')
    setAtaExtMode('create')
    setModalError(null)
    setIsCreating(true)
  }, [defaultDeviceSiteId, editableDeviceTypes, emptyForm])

  const handleOpenEdit = useCallback((d: Device) => {
    setModalError(null)
    setIsCreating(false)
    setEditTarget(d)
    setSelectedExtToAdd('')
    setVisibleAtaPwPorts(new Set())
    setAtaExtBulk('')
    setAtaFillPw('')
    setAtaExtMode('create')
    const deviceType = d.type === 'ata' ? 'ata' : 'phone'
    setForm({
      siteId: d.siteId || defaultDeviceSiteId,
      type: deviceType,
      make: d.make || (deviceType === 'phone' ? 'Yealink' : 'Audiocodes'),
      label: d.label || '',
      model: d.model || '',
      mac: formatMac(d.mac || ''),
      login: d.login || '',
      sipDomain: d.sipDomain || '',
      sipPort: d.sipPort != null ? String(d.sipPort) : '',
      transportType: d.transportType ?? null,
      autoDialPorts: d.autoDialPorts || '',
      webPassword: d.webPassword || '',
      assignedExtensions: Array.isArray(d.assignments)
        ? [...d.assignments].sort((a, b) => a.accountIndex - b.accountIndex).map((a) => a.extNumber)
        : (d.assignedExtensions || []),
      lineKeys: Array.isArray(d.lineKeys) && d.lineKeys.length
        ? DEFAULT_LINE_KEYS.map((base, i) => ({ ...base, ...(d.lineKeys[i] || {}) }))
        : DEFAULT_LINE_KEYS.map((k) => ({ ...k })),
      ataPorts: Array.isArray(d.ataPorts) && d.ataPorts.length
        ? defaultAtaPorts().map((base, i) => ({ ...base, ...(d.ataPorts![i] || {}), type: d.ataPorts![i]?.type || 'room' }))
        : defaultAtaPorts(),
    })
    setSelectedAssignedIdx(0)
  }, [defaultDeviceSiteId])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
    setAtaExtBulk('')
    setAtaFillPw('')
    setAtaExtMode('create')
  }, [])

  const parseExtensions = useCallback((raw: string): string[] => {
    return String(raw || '')
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
  }, [])

  const generateAtaPassword = useCallback((): string => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    const length = 12
    const bytes = new Uint32Array(length)
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes)
    } else {
      for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 0xffffffff)
    }
    let out = ''
    for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length]
    return out
  }, [])

  const handleInsertExtensions = useCallback(() => {
    const list = parseExtensions(ataExtBulk)
    if (!list.length) return
    setForm((p) => {
      const ports = p.ataPorts.map((ap, i) => {
        if (i >= list.length) return ap
        const ext = list[i]
        const pbx = pbxExtMap.get(ext)
        return pbx
          ? { ...ap, ext_number: ext, name: pbx.name || '', password: pbx.extPassword || '' }
          : { ...ap, ext_number: ext }
      })
      return { ...p, ataPorts: ports }
    })
  }, [ataExtBulk, parseExtensions, pbxExtMap])

  const handleApplyPasswordToAll = useCallback(() => {
    const pw = ataFillPw.trim()
    if (!pw) return
    setForm((p) => ({
      ...p,
      ataPorts: p.ataPorts.map((ap) => ({ ...ap, password: pw })),
    }))
  }, [ataFillPw])

  const handleGenerateRandomPasswords = useCallback(() => {
    setForm((p) => ({
      ...p,
      ataPorts: p.ataPorts.map((ap) =>
        ap.ext_number.trim() ? { ...ap, password: generateAtaPassword() } : ap
      ),
    }))
  }, [generateAtaPassword])

  const handleToggleExistingExt = useCallback((ext: PbxExtensionOption) => {
    const id = String(ext.extensionId || '').trim()
    if (!id) return
    setForm((p) => {
      const matchIdx = p.ataPorts.findIndex((ap) => ap.ext_number.trim() === id)
      const ports = [...p.ataPorts]
      if (matchIdx >= 0) {
        ports[matchIdx] = { port: ports[matchIdx].port, ext_number: '', type: 'room', password: '', name: 'Room', notes: '' }
        return { ...p, ataPorts: ports }
      }
      const emptyIdx = p.ataPorts.findIndex((ap) => !ap.ext_number.trim())
      if (emptyIdx < 0) return p
      ports[emptyIdx] = {
        ...ports[emptyIdx],
        ext_number: id,
        type: 'user',
        name: ext.name || '',
        password: ext.extPassword || '',
      }
      return { ...p, ataPorts: ports }
    })
  }, [])

  useEffect(() => {
    if (!showModal) return
    const len = form.assignedExtensions?.length || 0
    if (len === 0) {
      if (selectedAssignedIdx !== -1) setSelectedAssignedIdx(-1)
      return
    }
    if (selectedAssignedIdx < 0 || selectedAssignedIdx >= len) {
      setSelectedAssignedIdx(0)
    }
  }, [showModal, form.assignedExtensions, selectedAssignedIdx])

  useEffect(() => {
    if (!showModal || form.siteId || !defaultDeviceSiteId) return
    setForm((prev) => ({ ...prev, siteId: defaultDeviceSiteId }))
  }, [showModal, form.siteId, defaultDeviceSiteId])

  useEffect(() => {
    if (!showModal || form.type !== 'ata' || pbxExtMap.size === 0) return
    setForm((prev) => {
      let changed = false
      const ports = prev.ataPorts.map((ap) => {
        const num = ap.ext_number.trim()
        if (!num) return ap
        const pbxExt = pbxExtMap.get(num)
        if (!pbxExt) return ap
        const newName = pbxExt.name || ''
        const newPw = pbxExt.extPassword || ''
        if (ap.name === newName && ap.password === newPw) return ap
        changed = true
        return { ...ap, name: newName, password: newPw }
      })
      return changed ? { ...prev, ataPorts: ports } : prev
    })
  }, [showModal, form.type, pbxExtMap])

  const addSelectedExtension = useCallback(() => {
    const v = String(selectedExtToAdd || '').replace(/\D/g, '')
    if (!v) return
    setForm((p) => {
      if (p.assignedExtensions.includes(v)) return p
      return { ...p, assignedExtensions: [...p.assignedExtensions, v] }
    })
    setSelectedExtToAdd('')
    setSelectedAssignedIdx((prev) => (prev < 0 ? 0 : prev))
  }, [selectedExtToAdd])

  const moveAssignedExt = useCallback((idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir
    setForm((p) => {
      const list = [...p.assignedExtensions]
      if (nextIdx < 0 || nextIdx >= list.length) return p
      const tmp = list[idx]
      list[idx] = list[nextIdx]
      list[nextIdx] = tmp

      const a1 = idx + 1
      const a2 = nextIdx + 1
      const keys = (p.lineKeys || []).map((k) => {
        const type = String(k?.type || 'disabled')
        if (type !== 'line' && type !== 'blf') return k
        const acct = Number(k?.account) || 1
        if (acct === a1) return { ...k, account: a2 }
        if (acct === a2) return { ...k, account: a1 }
        return k
      })

      return { ...p, assignedExtensions: list, lineKeys: keys }
    })

    setSelectedAssignedIdx((cur) => {
      if (cur === idx) return nextIdx
      if (cur === nextIdx) return idx
      return cur
    })
  }, [])

  const removeAssignedExt = useCallback((idx: number) => {
    setForm((p) => {
      const list = [...p.assignedExtensions]
      const removedAccount = idx + 1
      list.splice(idx, 1)
      const keys = (p.lineKeys || []).map((k) => {
        const type = String(k?.type || 'disabled')
        if (type !== 'line' && type !== 'blf') return k
        const acct = Number(k?.account) || 1
        if (acct === removedAccount) return { type: 'disabled' as const }
        if (acct > removedAccount) return { ...k, account: acct - 1 }
        return k
      })
      return { ...p, assignedExtensions: list, lineKeys: keys }
    })

    setSelectedAssignedIdx((cur) => {
      const lenAfter = Math.max((form.assignedExtensions?.length || 0) - 1, 0)
      if (lenAfter === 0) return -1
      if (cur === idx) return Math.max(0, idx - 1)
      if (cur > idx) return cur - 1
      return cur
    })
  }, [form.assignedExtensions])

  const getKeyOwnerAccount = useCallback((lk: LineKeyConfig | undefined | null) => {
    const type = String((lk as any)?.type || 'disabled')
    if (type !== 'line' && type !== 'blf') return null
    return Number((lk as any)?.account) || 1
  }, [])

  const getAccountBounds = useCallback((account: number | null) => {
    if (!account) return { lowerMax: -1, upperMin: 16 }
    let lowerMax = -1
    let upperMin = 16
    const keys = form.lineKeys || []
    for (let i = 0; i < keys.length; i++) {
      const owner = getKeyOwnerAccount(keys[i])
      if (!owner) continue
      if (owner < account) lowerMax = Math.max(lowerMax, i)
      if (owner > account) upperMin = Math.min(upperMin, i)
    }
    return { lowerMax, upperMin }
  }, [form.lineKeys, getKeyOwnerAccount])

  const handleSave = useCallback(async () => {
    setModalError(null)
    const currentType = form.type === 'ata' ? 'ata' : 'phone'
    if (!canAccessDeviceType(currentType, 'edit')) {
      setModalError('You do not have permission to manage this device type.')
      return
    }
    if (!form.siteId) {
      setModalError('Site is required.')
      return
    }
    const rawMac = form.mac.replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (!rawMac || rawMac.length !== 12) {
      setModalError('MAC address must be exactly 12 hex characters.')
      return
    }
    if (form.type === 'phone' && form.assignedExtensions.length < 1) {
      setModalError('Assign at least one extension to this device.')
      return
    }

    if (form.type === 'ata') {
      for (const ap of form.ataPorts) {
        const num = ap.ext_number.trim()
        if (!num) continue
        const existsInPbx = pbxExtMap.has(num)
        if (!existsInPbx) {
          if (!ap.name.trim()) {
            setModalError(`Port ${ap.port}: Extension ${num} is new — Name is required.`)
            return
          }
          if (!ap.password.trim()) {
            setModalError(`Port ${ap.port}: Extension ${num} is new — Password is required.`)
            return
          }
        }
      }
    }

    setIsSaving(true)
    try {
      const payload: any = {
        siteId: form.siteId,
        type: form.type,
        make: form.make,
        label: form.label.trim() || '',
        mac: rawMac,
        model: form.model.trim() || undefined,
        login: form.login.trim() || '',
        sipDomain: form.sipDomain.trim() || null,
        sipPort: form.sipPort.trim() ? Number(form.sipPort.trim()) : null,
        transportType: form.transportType,
        autoDialPorts: form.autoDialPorts.trim() || null,
        webPassword: form.webPassword,
      }

      if (form.type === 'phone') {
        payload.assignedExtensions = form.assignedExtensions
        payload.lineKeys = form.lineKeys
      } else {
        payload.ataPorts = form.ataPorts
      }

      if (isCreating) {
        await createMutation.mutateAsync(payload)
        setNotification({ type: 'success', message: `Device ${formatMac(rawMac)} created.` })
      } else if (editTarget) {
        await updateMutation.mutateAsync({ deviceId: editTarget.id, ...payload })
        setNotification({ type: 'success', message: `Device ${formatMac(rawMac)} updated.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save device.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, canAccessDeviceType, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: 'Device deleted.' })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete device.') })
    }
  }, [deleteTarget, deleteMutation])

  const handleDownload = useCallback(async (deviceId: string, mac: string, isAta?: boolean, make?: string | null) => {
    try {
      const response = await downloadDeviceConfig(deviceId, adminScope)
      const disposition = response.headers['content-disposition'] || ''
      const filenameMatch = disposition.match(/filename=\"?([^\"]+)\"?/)
      const fallbackExt = isAta ? ((make === 'Adtran') ? 'txt' : 'ini') : 'cfg'
      const filename = filenameMatch?.[1] || `${mac}.${fallbackExt}`
      const blob = new Blob([response.data], { type: 'text/plain' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = filename
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to download config.') })
    }
  }, [adminScope])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = error ? apiErrorMessage(error, 'Failed to load devices.') : null

  return (
    <DashboardLayout>
      <div className="dev-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Devices</h1>
            <p className="page-subtitle">
              {data ? `${visibleDevices.length} device${visibleDevices.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {editableDeviceTypes.length > 0 && (
              <button className="primary-btn" onClick={handleOpenCreate}>
                New
              </button>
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

        {isLoading && !data ? (
          <div className="loading-state">Loading devices...</div>
        ) : visibleDevices.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No devices available.</p>
            <p className="empty-hint">This account has no device cards available for your current permissions.</p>
          </div>
        ) : (
          <div className="table-stack">
            {groupedDevices.map(({ type, items }) => (
              <div key={type} className="table-wrap">
                <table className="dev-table">
                  <DevicesTableColGroup
                    showClientNetworkColumns={showClientNetworkColumns}
                    showActionsColumn={showActionsColumn}
                  />
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Model</th>
                      <th>Label</th>
                      <th>Site</th>
                      <th>MAC</th>
                      <th>Extensions</th>
                      {showClientNetworkColumns && <th>SIP Port</th>}
                      {showClientNetworkColumns && <th>Transport</th>}
                      <th>Last Provision</th>
                      {showActionsColumn && <th style={{ textAlign: 'center' }}>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((d) => {
                      const isAta = d.type === 'ata'
                      const canEditThisType = canEdit && canAccessDeviceType(isAta ? 'ata' : 'phone', 'edit')
                      const canDeleteThisType = canDelete && canAccessDeviceType(isAta ? 'ata' : 'phone', 'delete')
                      const assigned: { extNumber: string; accountIndex: number; extName?: string | null }[] = Array.isArray(d.assignments)
                        ? [...d.assignments].sort((a, b) => a.accountIndex - b.accountIndex)
                        : (d.assignedExtensions || []).map((extNumber, index) => ({ extNumber, accountIndex: index + 1, extName: null }))
                      const ataAssigned = Array.isArray(d.ataPorts)
                        ? d.ataPorts.filter((p) => p.ext_number).length
                        : 0
                      const extsText = isAta
                        ? `${ataAssigned} / 24 ports`
                        : (assigned.length ? assigned.map((a) => formatAssignedExtensionLabel(a.extNumber, a.extName)).join(', ') : '\u2014')
                      const extsTitle = isAta
                        ? (d.ataPorts || [])
                            .filter((p) => p.ext_number)
                            .map((p) => `Port ${p.port}: ${formatAssignedExtensionLabel(p.ext_number, p.name)}`)
                            .join(', ')
                        : assigned.map((a) => formatAssignedExtensionLabel(a.extNumber, a.extName)).join(', ')
                      const lpText = formatProvision(d.lastProvision)
                      const siteText = d.siteId ? (siteNameById.get(d.siteId) || 'Unknown site') : '\u2014'
                      return (
                        <tr key={d.id}>
                          <td className="text-cell">{DEVICE_TYPE_LABELS[type]}</td>
                          <td className="text-cell">{[d.make, d.model].filter(Boolean).join(' ') || '\u2014'}</td>
                          <td className="text-cell">{d.label || '\u2014'}</td>
                          <td className="text-cell">{siteText}</td>
                          <td className="mac-cell">{d.mac ? formatMac(d.mac) : '\u2014'}</td>
                          <td className="text-cell exts-cell" title={extsTitle}>{extsText}</td>
                          {showClientNetworkColumns && <td className="text-cell">{d.sipPort != null ? d.sipPort : <span className="global-hint">Global</span>}</td>}
                          {showClientNetworkColumns && <td className="text-cell">{d.transportType != null ? ['UDP', 'TCP', 'TLS'][d.transportType] || d.transportType : <span className="global-hint">Global</span>}</td>}
                          <td className="text-cell" title={lpText}>{lpText || '\u2014'}</td>
                          {showActionsColumn && (
                            <td>
                              <div className="actions-cell">
                                {showDownloadAction && (
                                  isAta && !(d.make === 'Audiocodes' || d.make === 'Adtran') ? (
                                    <span className="icon-action-spacer" />
                                  ) : (
                                    <button
                                      className="icon-action"
                                      onClick={() => handleDownload(d.id, d.mac, isAta, d.make)}
                                      title={isAta ? (d.make === 'Adtran' ? 'Download .txt file' : 'Download .ini file') : 'Download .cfg file'}
                                    >
                                      <Download size={13} />
                                    </button>
                                  )
                                )}
                                {canEditThisType && (
                                  <button
                                    className="icon-action"
                                    onClick={() => handleOpenEdit(d)}
                                    title="Edit device"
                                  >
                                    <PenSquare size={13} />
                                  </button>
                                )}
                                {canDeleteThisType && (
                                  <button
                                    className="icon-action delete"
                                    onClick={() => setDeleteTarget(d)}
                                    disabled={deleteMutation.isPending}
                                    title="Delete device"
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
              {isCreating ? 'New Device' : 'Edit Device'}
            </h2>

            {modalError && (
              <div className="notification error" style={{ marginBottom: 12 }}>
                {modalError}
              </div>
            )}

            {/* Type */}
            <div className="modal-field">
              <label>Type</label>
              <select
                className="text-input"
                value={form.type}
                disabled={!isCreating}
                onChange={(e) => {
                  const t = e.target.value as 'phone' | 'ata'
                  const makes = DEVICE_MAKES[t] || []
                  const firstMake = makes[0]?.value || ''
                  const models = DEVICE_MODELS[firstMake] || []
                  setForm((p) => ({ ...p, type: t, make: firstMake, model: models[0] || '' }))
                }}
              >
                <option value="phone">Phone</option>
                <option value="ata">ATA</option>
              </select>
            </div>

            {/* Make */}
            <div className="modal-field">
              <label>Make</label>
              <select
                className="text-input"
                value={form.make}
                onChange={(e) => {
                  const m = e.target.value
                  const models = DEVICE_MODELS[m] || []
                  setForm((p) => ({ ...p, make: m, model: models[0] || '' }))
                }}
              >
                {(DEVICE_MAKES[form.type] || []).map((mk) => (
                  <option key={mk.value} value={mk.value}>{mk.label}</option>
                ))}
              </select>
            </div>

            {/* Model */}
            <div className="modal-field">
              <label>Model</label>
              {form.type === 'phone' ? (
                <>
                  <select
                    className="text-input"
                    value={(DEVICE_MODELS[form.make] || []).includes(form.model) ? form.model : '__other__'}
                    onChange={(e) => {
                      const v = e.target.value
                      setForm((p) => ({ ...p, model: v === '__other__' ? '' : v }))
                    }}
                  >
                    {(DEVICE_MODELS[form.make] || []).map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                    <option value="__other__">Other</option>
                  </select>
                  {!(DEVICE_MODELS[form.make] || []).includes(form.model) && (
                    <input
                      type="text"
                      className="text-input"
                      style={{ marginTop: 6 }}
                      placeholder="Enter model number"
                      value={form.model}
                      onChange={(e) => setForm((p) => ({ ...p, model: e.target.value }))}
                    />
                  )}
                </>
              ) : (
                <select
                  className="text-input"
                  value={form.model}
                  onChange={(e) => setForm((p) => ({ ...p, model: e.target.value }))}
                >
                  {(DEVICE_MODELS[form.make] || []).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              )}
            </div>

            {/* Label */}
            <div className="modal-field">
              <label>Label</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. Front Desk, Conference Room"
                value={form.label}
                onChange={(e) => setForm((p) => ({ ...p, label: e.target.value }))}
              />
            </div>

            <div className="modal-field">
              <label>Site</label>
              <select
                className="text-input"
                value={form.siteId}
                onChange={(e) => setForm((p) => ({ ...p, siteId: e.target.value }))}
                disabled={sites.length === 0}
              >
                <option value="">{sites.length === 0 ? 'No sites available' : 'Select a site...'}</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}{site.isPrimary ? ' (Primary)' : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* MAC */}
            <div className="modal-field">
              <label>MAC Address</label>
              <input
                type="text"
                className="text-input mono-input"
                placeholder="AA:BB:CC:DD:EE:FF"
                value={form.mac}
                onChange={(e) => setForm((p) => ({ ...p, mac: autoFormatMac(e.target.value) }))}
              />
            </div>

            {/* Login */}
            <div className="modal-field">
              <label>Login</label>
              <input
                type="text"
                className="text-input"
                placeholder="Device web login"
                autoComplete="off"
                value={form.login}
                onChange={(e) => setForm((p) => ({ ...p, login: e.target.value }))}
              />
            </div>

            {/* Web Password */}
            <div className="modal-field">
              <label>Web Password</label>
              <input
                type="text"
                className="text-input"
                placeholder="Global"
                autoComplete="off"
                value={form.webPassword}
                onChange={(e) => setForm((p) => ({ ...p, webPassword: e.target.value }))}
              />
            </div>

            {/* Domain (Adtran TA924e) */}
            {form.type === 'ata' && form.make === 'Adtran' && (
              <div className="modal-field">
                <label>Domain</label>
                <input
                  type="text"
                  className="text-input"
                  placeholder="IP address"
                  value={form.sipDomain}
                  onChange={(e) => setForm((p) => ({ ...p, sipDomain: e.target.value }))}
                />
                <span className="field-hint">Hint: For two-way audio. Adds a trunk domain line using the IP address.</span>
              </div>
            )}

            {/* SIP Port */}
            <div className="modal-field">
              <label>SIP Port</label>
              <input
                type="text"
                inputMode="numeric"
                className="text-input"
                placeholder={`Global (${globalSipPort})`}
                value={form.sipPort}
                onChange={(e) => setForm((p) => ({ ...p, sipPort: e.target.value.replace(/\D/g, '').slice(0, 5) }))}
              />
            </div>

            {/* Transport */}
            <div className="modal-field">
              <label>Transport</label>
              <select
                className="text-input"
                value={form.transportType === null ? '' : String(form.transportType)}
                onChange={(e) => {
                  const v = e.target.value
                  setForm((p) => ({ ...p, transportType: v === '' ? null : Number(v) }))
                }}
              >
                <option value="">{`Global (${globalTransportLabel})`}</option>
                <option value="0">UDP</option>
                <option value="1">TCP</option>
                <option value="2">TLS</option>
              </select>
            </div>

            {/* Auto Dial Ports — ATA (Audiocodes/Adtran) */}
            {form.type === 'ata' && (form.make === 'Audiocodes' || form.make === 'Adtran') && (
              <div className="modal-field">
                <label>Auto Dial Ports</label>
                <input
                  type="text"
                  className="text-input"
                  placeholder="0-1,2,3"
                  value={form.autoDialPorts}
                  onChange={(e) => setForm((p) => ({ ...p, autoDialPorts: e.target.value }))}
                />
              </div>
            )}

            {/* Extension Mode — ATA (Audiocodes/Adtran) */}
            {form.type === 'ata' && (form.make === 'Audiocodes' || form.make === 'Adtran') && (
              <div className="modal-field">
                <label>Extensions</label>
                <select
                  className="text-input"
                  value={ataExtMode}
                  onChange={(e) => setAtaExtMode(e.target.value === 'existing' ? 'existing' : 'create')}
                >
                  <option value="create">Create new extensions</option>
                  <option value="existing">Select existing extensions</option>
                </select>
              </div>
            )}

            {/* Bulk Add Extensions — ATA (Audiocodes/Adtran) */}
            {form.type === 'ata' && ataExtMode === 'create' && (form.make === 'Audiocodes' || form.make === 'Adtran') && (
              <div className="modal-field">
                <label>Bulk Add Extensions</label>
                <div className="ext-add-row">
                  <input
                    type="text"
                    className="text-input"
                    placeholder="e.g. 101, 102, 103, 104"
                    value={ataExtBulk}
                    onChange={(e) => setAtaExtBulk(e.target.value)}
                  />
                  <button type="button" className="ghost-btn small" onClick={handleInsertExtensions}>Insert</button>
                </div>
                <span className="field-hint">Paste a comma-separated list; fills Port Extension fields in order starting at Port 1.</span>
              </div>
            )}

            {/* ===== PHONE: Assigned Extensions + Line Keys ===== */}
            {form.type === 'phone' && (
              <>
                <div className="modal-field">
                  <label>Assigned Extensions *</label>
                  <div className="ext-add-row">
                    <select
                      className="text-input"
                      value={selectedExtToAdd}
                      onChange={(e) => setSelectedExtToAdd(e.target.value)}
                    >
                      <option value="">Select an extension…</option>
                      {availableExtensionOptions.map((opt) => (
                        <option key={opt.extensionId} value={opt.extensionId}>
                          {opt.extensionId}{opt.name ? ` — ${opt.name}` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      className="ghost-btn small"
                      type="button"
                      onClick={addSelectedExtension}
                      disabled={!selectedExtToAdd}
                    >
                      Add
                    </button>
                  </div>
                  <div className="assigned-list">
                    {form.assignedExtensions.length === 0 ? (
                      <div className="assigned-empty">No extensions assigned.</div>
                    ) : (
                      form.assignedExtensions.map((ext, idx) => (
                        <div
                          key={`${ext}-${idx}`}
                          className={`assigned-item ${selectedAssignedIdx === idx ? 'selected' : ''}`}
                          onClick={() => setSelectedAssignedIdx(idx)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setSelectedAssignedIdx(idx)
                            }
                          }}
                          title="Select to edit line keys for this account"
                        >
                          <span className="assigned-badge">Account {idx + 1}</span>
                          <span className="assigned-ext">{ext}</span>
                          <div className="assigned-actions">
                            <button
                              type="button"
                              className="tiny-btn"
                              onClick={(e) => { e.stopPropagation(); moveAssignedExt(idx, -1) }}
                              disabled={idx === 0}
                            >
                              Up
                            </button>
                            <button
                              type="button"
                              className="tiny-btn"
                              onClick={(e) => { e.stopPropagation(); moveAssignedExt(idx, 1) }}
                              disabled={idx === form.assignedExtensions.length - 1}
                            >
                              Down
                            </button>
                            <button
                              type="button"
                              className="tiny-btn danger"
                              onClick={(e) => { e.stopPropagation(); removeAssignedExt(idx) }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <span className="field-hint">
                    Click an extension card to select it (sets the active account). Order controls which account number each extension becomes (account.1, account.2, ...).
                  </span>
                </div>

                <div className="section-divider">
                  <span>Line Keys</span>
                </div>

                <div className="modal-field">
                  <table className="linekey-table">
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Type</th>
                        <th>Label</th>
                        <th>Value</th>
                        <th>Account</th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.lineKeys.map((lk, idx) => {
                        const keyType = lk.type || 'disabled'
                        const rowAccount = keyType === 'disabled' ? null : (Number(lk.account) || 1)
                        const bounds = getAccountBounds(activeAccount)
                        const inRange = activeAccount != null && idx > bounds.lowerMax && idx < bounds.upperMin
                        const ownedByActive = activeAccount != null && rowAccount === activeAccount
                        const locked = activeAccount == null
                          ? true
                          : (keyType === 'disabled' ? !inRange : !ownedByActive)
                        return (
                          <tr key={idx}>
                            <td className="linekey-name">{idx + 1}</td>
                            <td>
                              <select
                                className="linekey-select linekey-select-type"
                                value={keyType}
                                disabled={locked}
                                onChange={(e) => {
                                  const val = e.target.value as 'line' | 'blf' | 'disabled'
                                  setForm((p) => {
                                    const keys = [...p.lineKeys]
                                    const acct = activeAccount ?? 1
                                    if (val === 'line') keys[idx] = { type: 'line', account: acct }
                                    else if (val === 'blf') keys[idx] = { type: 'blf', label: keys[idx]?.label || '', value: keys[idx]?.value || '', account: acct }
                                    else keys[idx] = { type: 'disabled' }
                                    return { ...p, lineKeys: keys }
                                  })
                                }}
                              >
                                <option value="disabled">Blank</option>
                                <option value="line">Line</option>
                                <option value="blf">BLF</option>
                              </select>
                            </td>
                            <td className="linekey-cell-label">
                              {keyType === 'blf' ? (
                                <input
                                  className="linekey-input"
                                  type="text"
                                  placeholder="Label"
                                  value={lk.label || ''}
                                  disabled={locked}
                                  onChange={(e) => setForm((p) => {
                                    const keys = [...p.lineKeys]
                                    keys[idx] = { ...keys[idx], label: e.target.value }
                                    return { ...p, lineKeys: keys }
                                  })}
                                />
                              ) : (
                                <span className="linekey-placeholder" />
                              )}
                            </td>
                            <td className="linekey-cell-value">
                              {keyType === 'blf' ? (
                                <input
                                  className="linekey-input"
                                  type="text"
                                  placeholder="Ext #"
                                  value={lk.value || ''}
                                  disabled={locked}
                                  onChange={(e) => setForm((p) => {
                                    const keys = [...p.lineKeys]
                                    keys[idx] = { ...keys[idx], value: e.target.value }
                                    return { ...p, lineKeys: keys }
                                  })}
                                />
                              ) : (
                                <span className="linekey-placeholder" />
                              )}
                            </td>
                            <td className="linekey-cell-account">
                              {keyType === 'disabled'
                                ? <span className="linekey-placeholder" />
                                : <span className={`account-pill ${locked ? 'locked' : ''}`}>{rowAccount}</span>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  <span className="field-hint">
                    Select an extension card above to choose the active account. Keys already used by another account are locked until you set them back to Blank.
                  </span>
                </div>
              </>
            )}

            {/* ===== ATA: Port assignments ===== */}
            {form.type === 'ata' && ataExtMode === 'create' && (
              <>
                <div className="section-divider">
                  <span>ATA Ports</span>
                </div>

                <div className="modal-field">
                  <div className="ext-add-row">
                    <input
                      type="text"
                      className="text-input"
                      placeholder="Password for all ports"
                      value={ataFillPw}
                      onChange={(e) => setAtaFillPw(e.target.value)}
                    />
                    <button type="button" className="ghost-btn small" onClick={handleApplyPasswordToAll}>Apply to All</button>
                    <button type="button" className="ghost-btn small" onClick={handleGenerateRandomPasswords}>Generate Random</button>
                  </div>
                  <span className="field-hint">&quot;Apply to All&quot; sets one password on all 24 ports. &quot;Generate Random&quot; sets a unique password on each port that has an extension.</span>
                </div>

                <div className="modal-field">
                  <table className="linekey-table ata-table">
                    <thead>
                      <tr>
                        <th style={{ width: '6%' }}>Port</th>
                        <th style={{ width: '14%' }}>Extension</th>
                        <th style={{ width: '16%' }}>Type</th>
                        <th style={{ width: '18%' }}>Password</th>
                        <th style={{ width: '20%' }}>Name</th>
                        <th style={{ width: '26%' }}>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.ataPorts.map((ap, idx) => {
                        const extExists = pbxExtMap.has(ap.ext_number)
                        const pwVisible = visibleAtaPwPorts.has(idx)
                        return (
                          <tr key={idx}>
                            <td className="linekey-name">{ap.port}</td>
                            <td>
                              <input
                                className="linekey-input"
                                type="text"
                                placeholder="Ext #"
                                value={ap.ext_number}
                                onChange={(e) => setForm((p) => {
                                  const ports = [...p.ataPorts]
                                  ports[idx] = { ...ports[idx], ext_number: e.target.value }
                                  return { ...p, ataPorts: ports }
                                })}
                                onBlur={() => {
                                  const num = ap.ext_number.trim()
                                  if (!num) return
                                  const pbxExt = pbxExtMap.get(num)
                                  if (pbxExt) {
                                    setForm((p) => {
                                      const ports = [...p.ataPorts]
                                      ports[idx] = {
                                        ...ports[idx],
                                        name: pbxExt.name || '',
                                        password: pbxExt.extPassword || '',
                                      }
                                      return { ...p, ataPorts: ports }
                                    })
                                  }
                                }}
                              />
                            </td>
                            <td>
                              <select
                                className="linekey-input"
                                value={ap.type || 'room'}
                                onChange={(e) => setForm((p) => {
                                  const ports = [...p.ataPorts]
                                  const newType = e.target.value
                                  const nameUpdate = newType === 'room' ? 'Room' : (ap.type === 'room' ? '' : ports[idx].name)
                                  ports[idx] = { ...ports[idx], type: newType, name: nameUpdate }
                                  return { ...p, ataPorts: ports }
                                })}
                              >
                                {ATA_TYPE_OPTIONS.map((o) => (
                                  <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <div className="ata-pw-wrap">
                                <input
                                  className="linekey-input ata-pw-input"
                                  type={pwVisible ? 'text' : 'password'}
                                  placeholder={extExists ? '••••••' : 'SIP secret'}
                                  value={ap.password}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => setForm((p) => {
                                    const ports = [...p.ataPorts]
                                    ports[idx] = { ...ports[idx], password: e.target.value }
                                    return { ...p, ataPorts: ports }
                                  })}
                                />
                                {ap.password && (
                                  <button
                                    type="button"
                                    className="ata-pw-toggle"
                                    tabIndex={-1}
                                    title={pwVisible ? 'Hide password' : 'Show password'}
                                    onClick={() => setVisibleAtaPwPorts((prev) => {
                                      const next = new Set(prev)
                                      if (next.has(idx)) next.delete(idx)
                                      else next.add(idx)
                                      return next
                                    })}
                                  >
                                    {pwVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td>
                              <input
                                className={`linekey-input${ap.type === 'room' ? ' input-disabled' : ''}`}
                                type="text"
                                placeholder={ap.type === 'room' ? '' : 'Name'}
                                value={ap.name}
                                readOnly={ap.type === 'room'}
                                tabIndex={ap.type === 'room' ? -1 : undefined}
                                onChange={(e) => setForm((p) => {
                                  const ports = [...p.ataPorts]
                                  ports[idx] = { ...ports[idx], name: e.target.value }
                                  return { ...p, ataPorts: ports }
                                })}
                              />
                            </td>
                            <td>
                              <input
                                className="linekey-input"
                                type="text"
                                placeholder="Notes"
                                value={ap.notes}
                                onChange={(e) => setForm((p) => {
                                  const ports = [...p.ataPorts]
                                  ports[idx] = { ...ports[idx], notes: e.target.value }
                                  return { ...p, ataPorts: ports }
                                })}
                              />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* ===== ATA: Select existing extensions ===== */}
            {form.type === 'ata' && ataExtMode === 'existing' && (
              <>
                <div className="section-divider">
                  <span>Select Existing Extensions</span>
                </div>

                <div className="modal-field">
                  {(() => {
                    const selectedCount = form.ataPorts.filter((ap) => ap.ext_number.trim()).length
                    const full = selectedCount >= form.ataPorts.length
                    const options = pbxExtData?.extensions || []
                    return (
                      <>
                        <div className="existing-ext-scroll">
                          <table className="linekey-table existing-ext-table">
                            <thead>
                              <tr>
                                <th style={{ width: '10%' }}></th>
                                <th style={{ width: '12%' }}></th>
                                <th style={{ width: '28%' }}>Extension</th>
                                <th style={{ width: '50%' }}>Name</th>
                              </tr>
                            </thead>
                            <tbody>
                              {options.length === 0 ? (
                                <tr>
                                  <td colSpan={4} className="existing-ext-empty">No existing extensions found.</td>
                                </tr>
                              ) : (
                                options.map((ext) => {
                                  const id = String(ext.extensionId || '').trim()
                                  const assignedPort = form.ataPorts.find((ap) => ap.ext_number.trim() === id)
                                  const checked = Boolean(assignedPort)
                                  const taken = checked ? undefined : takenByOtherDevices.get(id)
                                  const disabled = Boolean(taken) || (!checked && full)
                                  return (
                                    <tr
                                      key={id}
                                      className={`existing-ext-row ${checked ? 'checked' : ''} ${taken ? 'taken' : ''}`}
                                      title={taken ? `Already assigned to ${taken.label}` : undefined}
                                      onClick={() => { if (taken) return; if (checked || !full) handleToggleExistingExt(ext) }}
                                    >
                                      <td className={`existing-ext-port ${taken ? 'taken' : ''}`}>
                                        {checked ? assignedPort!.port : (taken?.port ?? '')}
                                      </td>
                                      <td className="existing-ext-check">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={disabled}
                                          onChange={() => handleToggleExistingExt(ext)}
                                          onClick={(e) => e.stopPropagation()}
                                        />
                                      </td>
                                      <td className="existing-ext-num">{id}</td>
                                      <td className="existing-ext-name">{ext.name || '\u2014'}</td>
                                    </tr>
                                  )
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                        <span className="field-hint">
                          {selectedCount} of {form.ataPorts.length} ports selected. Ports fill in the order you tick extensions.
                          {full ? ' All ports are full — untick one to select another.' : ''}
                        </span>
                      </>
                    )
                  })()}
                </div>
              </>
            )}

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>
                Cancel
              </button>
              {canEdit && (
                <button className="primary-btn" onClick={handleSave} disabled={isSaving}>
                  {isSaving ? 'Saving...' : (isCreating ? 'Create Device' : 'Save Changes')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Device</h2>
            <p className="modal-body">
              Delete device <strong>{formatMac(deleteTarget.mac)}</strong>? This will remove its extension assignments.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button className="delete-btn-confirm" onClick={handleDelete} disabled={deleteMutation.isPending}>
                {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .dev-container {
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
        }
        .ghost-btn:hover:not(:disabled) {
          background: #f7f6f3;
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
        .dev-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
          font-size: 13px;
          font-family: inherit;
        }
        .dev-table th {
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
        .dev-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          white-space: nowrap;
        }
        .dev-table tbody tr:last-child td {
          border-bottom: none;
        }
        .dev-table tbody tr:hover {
          background: #fafaf9;
        }
        .text-cell {
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .mac-cell {
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .exts-cell {
          max-width: 320px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .ata-table th:nth-child(1) { width: 8% !important; }
        .ata-table th:nth-child(2) { width: 20% !important; }
        .ata-table th:nth-child(3) { width: 20% !important; }
        .ata-table th:nth-child(4) { width: 24% !important; }
        .ata-table th:nth-child(5) { width: 28% !important; }
        .ata-pw-wrap {
          position: relative;
        }
        .ata-pw-input {
          padding-right: 28px !important;
        }
        .ata-pw-toggle {
          position: absolute;
          right: 4px;
          top: 50%;
          transform: translateY(-50%);
          background: none;
          border: none;
          cursor: pointer;
          padding: 2px;
          color: #999;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 4px;
        }
        .ata-pw-toggle:hover {
          color: #37352f;
          background: #f0f0ee;
        }
        .actions-cell {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 1px;
        }
        .icon-action-spacer {
          display: inline-block;
          width: 28px;
          height: 28px;
          flex: 0 0 28px;
        }
        .icon-action {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          flex: 0 0 28px;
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
          width: 560px;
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
        .global-hint {
          font-size: 12px;
          color: #a5a5a0;
          font-style: italic;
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
        .ext-add-row {
          display: flex;
          gap: 8px;
        }
        .assigned-list {
          margin-top: 10px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .assigned-empty {
          font-size: 12px;
          color: #a5a5a0;
        }
        .assigned-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 8px 10px;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          background: #fafaf9;
          cursor: pointer;
          transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
        }
        .assigned-item:hover {
          background: #f7f6f3;
        }
        .assigned-item.selected {
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
          background: #fff;
        }
        .assigned-badge {
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .assigned-ext {
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          color: #37352f;
        }
        .assigned-actions {
          margin-left: auto;
          display: flex;
          gap: 6px;
        }
        .tiny-btn {
          padding: 5px 8px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 12px;
          cursor: pointer;
          color: #37352f;
          font-family: inherit;
        }
        .tiny-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .tiny-btn.danger:hover:not(:disabled) {
          background: #fce8e6;
          border-color: #f0b8b4;
          color: #c0362c;
        }

        .existing-ext-scroll {
          max-height: 320px;
          overflow-y: auto;
        }
        .existing-ext-table {
          margin: 0;
        }
        .existing-ext-table thead th {
          position: sticky;
          top: 0;
          background: #f7f6f3;
          z-index: 1;
        }
        /* Frame drawn around columns 2-4 so the port gutter (col 1) sits outside it */
        .existing-ext-scroll .existing-ext-table th:nth-child(2),
        .existing-ext-scroll .existing-ext-table td:nth-child(2) {
          border-left: 1px solid #e9e9e7;
          padding-left: 8px;
        }
        .existing-ext-scroll .existing-ext-table th:nth-child(4),
        .existing-ext-scroll .existing-ext-table td:nth-child(4) {
          border-right: 1px solid #e9e9e7;
        }
        .existing-ext-scroll .existing-ext-table thead th:nth-child(2),
        .existing-ext-scroll .existing-ext-table thead th:nth-child(3),
        .existing-ext-scroll .existing-ext-table thead th:nth-child(4) {
          border-top: 1px solid #e9e9e7;
        }
        .existing-ext-scroll .existing-ext-table tbody tr:last-child td:nth-child(2),
        .existing-ext-scroll .existing-ext-table tbody tr:last-child td:nth-child(3),
        .existing-ext-scroll .existing-ext-table tbody tr:last-child td:nth-child(4) {
          border-bottom: 1px solid #e9e9e7;
        }
        /* Port gutter: outside the frame, blue, no separators */
        .existing-ext-scroll .existing-ext-table th:nth-child(1),
        .existing-ext-scroll .existing-ext-table td:nth-child(1) {
          border: none;
          background: transparent;
        }
        .existing-ext-port {
          text-align: right;
          padding-right: 12px;
          color: var(--app-accent);
          font-weight: 700;
          font-variant-numeric: tabular-nums;
        }
        .existing-ext-check {
          text-align: center;
        }
        .existing-ext-check input {
          cursor: pointer;
        }
        .existing-ext-num {
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          color: #37352f;
        }
        .existing-ext-name {
          color: #37352f;
        }
        .existing-ext-row {
          cursor: pointer;
          transition: background 0.12s;
        }
        .existing-ext-row:hover {
          background: #f7f6f3;
        }
        .existing-ext-row.checked {
          background: #fff;
        }
        /* Blue stick only to the left of the checkbox, only when checked */
        .existing-ext-row.checked .existing-ext-check {
          box-shadow: inset 2px 0 0 var(--app-accent);
        }
        /* Extensions already used by another device: grayed out, not selectable */
        .existing-ext-row.taken {
          cursor: not-allowed;
        }
        .existing-ext-row.taken:hover {
          background: transparent;
        }
        .existing-ext-row.taken .existing-ext-num,
        .existing-ext-row.taken .existing-ext-name {
          color: #a5a5a0;
        }
        .existing-ext-row.taken .existing-ext-check input {
          cursor: not-allowed;
        }
        .existing-ext-port.taken {
          color: #a5a5a0;
          font-weight: 600;
        }
        .existing-ext-empty {
          font-size: 12px;
          color: #a5a5a0;
          text-align: center;
          padding: 16px 10px;
        }

        .account-pill {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 28px;
          height: 22px;
          padding: 0 6px;
          border-radius: 999px;
          border: 1px solid #e0e0de;
          background: #fff;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
        }
        .account-pill.locked {
          opacity: 0.6;
        }

        .linekey-table {
          width: 100%;
          table-layout: fixed;
          border-collapse: collapse;
          font-size: 13px;
        }
        .linekey-table th:nth-child(1) { width: 8%; }
        .linekey-table th:nth-child(2) { width: 18%; }
        .linekey-table th:nth-child(3) { width: 30%; }
        .linekey-table th:nth-child(4) { width: 30%; }
        .linekey-table th:nth-child(5) { width: 14%; }
        .linekey-table th {
          text-align: left;
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.3px;
          padding: 6px 6px 6px 0;
          border-bottom: 1px solid #e9e9e7;
        }
        .linekey-table td {
          padding: 6px 6px 6px 0;
          vertical-align: middle;
          border-bottom: 1px solid #f0f0ee;
        }
        .linekey-table tr:last-child td {
          border-bottom: none;
        }
        .linekey-name {
          font-weight: 500;
          color: #37352f;
          white-space: nowrap;
          text-align: center;
        }
        .linekey-select {
          width: 100%;
          padding: 4px 6px;
          border: 1px solid #e0e0de;
          border-radius: 4px;
          font-size: 13px;
          font-family: inherit;
          background: #fff;
          color: #37352f;
        }
        .linekey-select-account {
          width: 46px;
          padding-right: 0;
        }
        .linekey-input {
          width: 100%;
          padding: 4px 6px;
          border: 1px solid #e0e0de;
          border-radius: 4px;
          font-size: 13px;
          font-family: inherit;
          color: #37352f;
          box-sizing: border-box;
        }
        .linekey-input.input-disabled {
          background: #f7f6f3 !important;
          color: #a5a5a0 !important;
          cursor: default;
        }
        .linekey-placeholder {
          display: inline-block;
          min-height: 18px;
          width: 100%;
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

