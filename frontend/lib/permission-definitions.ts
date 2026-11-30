export type PermissionAction = 'view' | 'edit' | 'delete' | 'manage'

export interface PermissionRestrictionDef {
  key: string
  label: string
}

export interface PermissionChildDef {
  key: string
  label: string
  actions: PermissionAction[]
}

export interface PermissionModuleDef {
  key: string
  label: string
  actions: PermissionAction[]
  restrictions?: PermissionRestrictionDef[]
  children?: PermissionChildDef[]
}

export const CALL_HISTORY_RECORDINGS_PERMISSION = 'call_history.recordings'
export const WAKEUP_CALL_SETTINGS_PERMISSION = 'wakeup_calls.settings'

export const EXTENSION_TYPE_PERMISSION_SEGMENTS = {
  user: 'users',
  department: 'departments',
  common_area: 'common_area',
  room: 'rooms',
} as const

export const DEVICE_TYPE_PERMISSION_SEGMENTS = {
  phone: 'phone',
  ata: 'ata',
} as const

export function getExtensionTypePermissionKey(
  extensionType: keyof typeof EXTENSION_TYPE_PERMISSION_SEGMENTS | string,
  action: PermissionAction
): string {
  const segment = EXTENSION_TYPE_PERMISSION_SEGMENTS[extensionType as keyof typeof EXTENSION_TYPE_PERMISSION_SEGMENTS]
    || EXTENSION_TYPE_PERMISSION_SEGMENTS.user
  return `extensions.${segment}.${action}`
}

export function getDeviceTypePermissionKey(
  deviceType: keyof typeof DEVICE_TYPE_PERMISSION_SEGMENTS | string,
  action: PermissionAction
): string {
  const segment = DEVICE_TYPE_PERMISSION_SEGMENTS[deviceType as keyof typeof DEVICE_TYPE_PERMISSION_SEGMENTS]
    || DEVICE_TYPE_PERMISSION_SEGMENTS.phone
  return `devices.${segment}.${action}`
}

export const CLIENT_PERMISSION_MODULES: PermissionModuleDef[] = [
  {
    key: 'home',
    label: 'Home',
    actions: ['view'],
  },
  {
    key: 'call_history',
    label: 'Call History',
    actions: ['view'],
    restrictions: [
      { key: CALL_HISTORY_RECORDINGS_PERMISSION, label: 'Recording Column' },
    ],
  },
  {
    key: 'interactions',
    label: 'Interactions',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'voicemail',
    label: 'Voicemail',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'users',
    label: 'Users',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'extensions',
    label: 'Extensions',
    actions: ['view', 'edit', 'delete'],
    children: [
      { key: 'users', label: 'Users', actions: ['view', 'edit', 'delete'] },
      { key: 'departments', label: 'Departments', actions: ['view', 'edit', 'delete'] },
      { key: 'common_area', label: 'Common Area', actions: ['view', 'edit', 'delete'] },
      { key: 'rooms', label: 'Rooms', actions: ['view', 'edit', 'delete'] },
    ],
  },
  {
    key: 'devices',
    label: 'Devices',
    actions: ['view', 'edit', 'delete'],
    children: [
      { key: 'phone', label: 'Phone', actions: ['view', 'edit', 'delete'] },
      { key: 'ata', label: 'ATA', actions: ['view', 'edit', 'delete'] },
    ],
  },
  {
    key: 'numbers',
    label: 'Numbers',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'system_recordings',
    label: 'System Recordings',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'announcements',
    label: 'Announcements',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'music_on_hold',
    label: 'Music on Hold',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'ring_groups',
    label: 'Ring Groups',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'ivr',
    label: 'IVR',
    actions: ['view', 'edit', 'delete'],
  },
  {
    key: 'wakeup_calls',
    label: 'Wakeup Calls',
    actions: ['view', 'edit', 'delete'],
    restrictions: [
      { key: WAKEUP_CALL_SETTINGS_PERMISSION, label: 'Settings' },
    ],
  },
  {
    key: 'billing',
    label: 'Billing',
    actions: ['view', 'edit'],
  },
  {
    key: 'account_settings',
    label: 'Account Settings',
    actions: ['view', 'edit', 'delete'],
    children: [
      { key: 'profile', label: 'Profile', actions: ['view', 'edit'] },
      { key: 'account', label: 'Account', actions: ['view', 'edit'] },
      { key: 'sites', label: 'Sites', actions: ['view', 'edit', 'delete'] },
      { key: 'users', label: 'Users', actions: ['view', 'edit', 'delete'] },
    ],
  },
  {
    key: 'preferences',
    label: 'Preferences',
    actions: ['view', 'edit'],
  },
]

export const ADMIN_PERMISSION_MODULES: PermissionModuleDef[] = [
  { key: 'trunks', label: 'Trunks', actions: ['view', 'edit'] },
  { key: 'inbound_routes', label: 'Inbound Routes', actions: ['view', 'edit', 'delete'] },
  { key: 'outbound_routes', label: 'Outbound Routes', actions: ['view', 'edit', 'delete'] },
  { key: 'pbx_system', label: 'PBX System', actions: ['view'] },
  { key: 'pbx_firewall', label: 'PBX Firewall', actions: ['view', 'edit'] },
  { key: 'bulk_freepbx', label: 'Bulk FreePBX', actions: ['view', 'edit', 'delete'] },
  { key: 'accounts', label: 'Accounts', actions: ['view', 'edit', 'delete'] },
  { key: 'permissions', label: 'Permissions', actions: ['view', 'edit'] },
  { key: 'twilio_settings', label: 'Twilio Settings', actions: ['view', 'edit'] },
  { key: 'freepbx_integration', label: 'FreePBX Integration', actions: ['view', 'edit'] },
  { key: 'asterisk_integration', label: 'Asterisk Integration', actions: ['view', 'edit'] },
  { key: 'asterisk_servers', label: 'Asterisk Servers', actions: ['manage'] },
  { key: 'openai_integration', label: 'OpenAI Integration', actions: ['view', 'edit'] },
  { key: 'email_integration', label: 'Email Integration', actions: ['view', 'edit'] },
  { key: 'yealink_provision', label: 'Yealink Provision', actions: ['view', 'edit'] },
  { key: 'webphone_settings', label: 'Webphone Settings', actions: ['view', 'edit'] },
  { key: 'system_monitor', label: 'System Monitor', actions: ['view'] },
]

const ALL_PERMISSION_MODULES = [...CLIENT_PERMISSION_MODULES, ...ADMIN_PERMISSION_MODULES]

const MODULE_LABELS = new Map(ALL_PERMISSION_MODULES.map((module) => [module.key, module.label]))
const RESTRICTION_LABELS = new Map(
  ALL_PERMISSION_MODULES.flatMap((module) =>
    (module.restrictions || []).map((restriction) => [restriction.key, restriction.label] as const)
  )
)
const CHILD_LABELS = new Map(
  ALL_PERMISSION_MODULES.flatMap((module) =>
    (module.children || []).map((child) => [`${module.key}.${child.key}`, child.label] as const)
  )
)

export function getPermissionModuleLabel(permissionKey: string): string {
  const moduleKey = permissionKey.split('.')[0]
  return MODULE_LABELS.get(moduleKey) || moduleKey
}

export function getPermissionDisplayLabel(permissionKey: string): string {
  const restrictionLabel = RESTRICTION_LABELS.get(permissionKey)
  if (restrictionLabel) return restrictionLabel

  const parts = permissionKey.split('.')
  if (parts.length >= 3) {
    const childLabel = CHILD_LABELS.get(`${parts[0]}.${parts[1]}`)
    if (childLabel) {
      const action = parts[2]
      if (action === 'view') return `${childLabel} View`
      if (action === 'edit') return `${childLabel} Edit`
      if (action === 'delete') return `${childLabel} Delete`
      return `${childLabel} ${action}`
    }
  }

  const action = parts[1]
  if (action === 'view') return 'View'
  if (action === 'edit') return 'Edit'
  if (action === 'delete') return 'Delete'
  if (action === 'manage') return 'Manage'
  return action || permissionKey
}

