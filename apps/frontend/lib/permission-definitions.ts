import type { PermissionAction, PermissionModuleDef } from '@wisecall/types'


export const CALL_HISTORY_RECORDINGS_PERMISSION = 'call_history.recordings'
export const WAKEUP_CALL_SETTINGS_PERMISSION = 'wakeup_calls.settings'

export const EXTENSION_TYPE_PERMISSION_SEGMENTS = {
  user: 'users',
  department: 'departments',
  common_area: 'common_area',
  room: 'rooms',
  fax: 'fax',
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

/** The customer app: what members see in their own portal. */
export const CUSTOMER_APP_PERMISSION_MODULES: PermissionModuleDef[] = [
  { key: 'home', label: 'Home', actions: ['view'] },
  {
    key: 'call_history',
    label: 'Call History',
    actions: ['view'],
    restrictions: [{ key: CALL_HISTORY_RECORDINGS_PERMISSION, label: 'Recording Column' }],
  },
  { key: 'interactions', label: 'Interactions', actions: ['view', 'edit', 'delete'] },
  { key: 'voicemail', label: 'Voicemail', actions: ['view', 'edit', 'delete'] },
  {
    key: 'account_settings',
    label: 'Account Settings',
    actions: ['view'],
    children: [
      { key: 'profile', label: 'Profile', actions: ['view', 'edit'] },
      { key: 'account', label: 'Account', actions: ['view', 'edit'] },
      { key: 'sites', label: 'Sites', actions: ['view', 'edit', 'delete'] },
    ],
  },
]

/** One account's phone system and people (the account workspace). */
export const ACCOUNT_WORKSPACE_PERMISSION_MODULES: PermissionModuleDef[] = [
  { key: 'users', label: 'Users', actions: ['view', 'edit', 'delete'] },
  {
    key: 'extensions',
    label: 'Extensions',
    actions: ['view', 'edit', 'delete'],
    children: [
      { key: 'users', label: 'Users', actions: ['view', 'edit', 'delete'] },
      { key: 'departments', label: 'Departments', actions: ['view', 'edit', 'delete'] },
      { key: 'common_area', label: 'Common Area', actions: ['view', 'edit', 'delete'] },
      { key: 'rooms', label: 'Rooms', actions: ['view', 'edit', 'delete'] },
      { key: 'fax', label: 'Fax', actions: ['view', 'edit', 'delete'] },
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
  { key: 'numbers', label: 'Numbers', actions: ['view', 'edit', 'delete'] },
  { key: 'inbound_routes', label: 'Inbound Routes', actions: ['view', 'edit', 'delete'] },
  { key: 'outbound_routes', label: 'Outbound Routes', actions: ['view', 'edit', 'delete'] },
  { key: 'class_of_service', label: 'Class of Service', actions: ['view', 'edit', 'delete'] },
  { key: 'trunks', label: 'Trunks', actions: ['view', 'edit'] },
  { key: 'ivr', label: 'IVR', actions: ['view', 'edit', 'delete'] },
  { key: 'ring_groups', label: 'Ring Groups', actions: ['view', 'edit', 'delete'] },
  { key: 'system_recordings', label: 'System Recordings', actions: ['view', 'edit', 'delete'] },
  { key: 'announcements', label: 'Announcements', actions: ['view', 'edit', 'delete'] },
  { key: 'music_on_hold', label: 'Music on Hold', actions: ['view', 'edit', 'delete'] },
  {
    key: 'wakeup_calls',
    label: 'Wakeup Calls',
    actions: ['view', 'edit', 'delete'],
    restrictions: [{ key: WAKEUP_CALL_SETTINGS_PERMISSION, label: 'Settings' }],
  },
  { key: 'billing', label: 'Billing', actions: ['view', 'edit'] },
]

/** The platform console (staff only). */
export const CONSOLE_PERMISSION_MODULES: PermissionModuleDef[] = [
  { key: 'accounts', label: 'Accounts', actions: ['view', 'edit', 'delete'] },
  { key: 'customer_users', label: 'Customer Users', actions: ['view', 'edit', 'delete'] },
  { key: 'admins', label: 'Admins', actions: ['view', 'edit', 'delete'] },
  { key: 'permissions', label: 'Permissions', actions: ['view', 'edit'] },
  { key: 'asterisk_servers', label: 'Asterisk Servers', actions: ['view', 'edit', 'delete'] },
  { key: 'email_integration', label: 'Email Integration', actions: ['view', 'edit'] },
  { key: 'yealink_provision', label: 'Yealink Provision', actions: ['view', 'edit'] },
  { key: 'webphone_settings', label: 'Webphone', actions: ['view'] },
  { key: 'openai_integration', label: 'OpenAI Integration', actions: ['view', 'edit'] },
  { key: 'system_monitor', label: 'System Monitor', actions: ['view'] },
]

export const PERMISSION_SECTIONS: { title: string; modules: PermissionModuleDef[] }[] = [
  { title: 'Customer App', modules: CUSTOMER_APP_PERMISSION_MODULES },
  { title: 'Account Workspace', modules: ACCOUNT_WORKSPACE_PERMISSION_MODULES },
  { title: 'Console', modules: CONSOLE_PERMISSION_MODULES },
]

export const ALL_PERMISSION_MODULES = PERMISSION_SECTIONS.flatMap((section) => section.modules)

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
  return action || permissionKey
}

