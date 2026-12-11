// The permission catalog: every permission key, how the Permissions page groups it, and which
// roles get it by default. The backend adds new keys (with these default grants) to the
// database at startup; after that, grants are managed on the Permissions page.

import { PLATFORM_ROLES, ROLES, type Role } from './roles.ts'
import { EXTENSION_TYPES, EXTENSION_TYPE_LABELS, EXTENSION_TYPE_PERMISSION_SEGMENTS } from './extensions.ts'
import { DEVICE_TYPES, DEVICE_TYPE_LABELS } from './devices.ts'

export const PERMISSION_ACTIONS = ['view', 'edit', 'delete'] as const

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]

/** `client` keys guard the customer side; `admin` keys guard staff-managed areas. */
export type PermissionCategory = 'client' | 'admin'

export interface PermissionGrant {
  description: string
  /** Roles granted this permission when it is first added. */
  roles: readonly Role[]
}

export type PermissionActionGrants = Partial<Record<PermissionAction, PermissionGrant>>

export interface PermissionChildDef {
  key: string
  label: string
  actions: PermissionActionGrants
}

export interface PermissionRestrictionDef extends PermissionGrant {
  key: string
  label: string
}

export interface PermissionModuleDef {
  key: string
  label: string
  category: PermissionCategory
  actions: PermissionActionGrants
  restrictions?: PermissionRestrictionDef[]
  children?: PermissionChildDef[]
}

export interface PermissionDefinition extends PermissionGrant {
  key: string
  category: PermissionCategory
}

const EVERYONE: readonly Role[] = ROLES
const MANAGERS: readonly Role[] = [...PLATFORM_ROLES, 'account_owner', 'account_admin']
const OWNERS: readonly Role[] = [...PLATFORM_ROLES, 'account_owner']
const STAFF: readonly Role[] = PLATFORM_ROLES
const SUPER_ADMIN: readonly Role[] = ['super_admin']

/** View / Create-update / Delete with the same roles, e.g. `crud('IVR menus', MANAGERS)`. */
function crud(noun: string, roles: readonly Role[]): PermissionActionGrants {
  return {
    view: { description: `View ${noun}`, roles },
    edit: { description: `Create/update ${noun}`, roles },
    delete: { description: `Delete ${noun}`, roles },
  }
}

/** One card per type on a typed page (Extensions, Devices). */
function typeCard(key: string, label: string, noun: string, roles: readonly Role[]): PermissionChildDef {
  return {
    key,
    label,
    actions: {
      view: { description: `View ${noun} card`, roles },
      edit: { description: `Create/update ${noun}`, roles },
      delete: { description: `Delete ${noun}`, roles },
    },
  }
}

/** "Common Area" -> "common area"; acronyms like "ATA" stay as they are. */
function lowerLabel(label: string): string {
  return label === label.toUpperCase() ? label : label.toLowerCase()
}

export const CALL_HISTORY_RECORDINGS_PERMISSION = 'call_history.recordings'
export const WAKEUP_CALL_SETTINGS_PERMISSION = 'wakeup_calls.settings'

/** The customer app: what members see in their own portal. */
export const CUSTOMER_APP_PERMISSION_MODULES: PermissionModuleDef[] = [
  {
    key: 'home',
    label: 'Home',
    category: 'client',
    actions: { view: { description: 'View home dashboard', roles: EVERYONE } },
  },
  {
    key: 'call_history',
    label: 'Call History',
    category: 'client',
    actions: { view: { description: 'View PBX call history', roles: EVERYONE } },
    restrictions: [
      {
        key: CALL_HISTORY_RECORDINGS_PERMISSION,
        label: 'Recording Column',
        description: 'View recording column in PBX call history',
        roles: EVERYONE,
      },
    ],
  },
  {
    key: 'interactions',
    label: 'Interactions',
    category: 'client',
    actions: { ...crud('interactions', MANAGERS), view: { description: 'View interactions', roles: EVERYONE } },
  },
  {
    key: 'voicemail',
    label: 'Voicemail',
    category: 'client',
    actions: {
      view: { description: 'View voicemail messages', roles: EVERYONE },
      edit: { description: 'Manage voicemail messages', roles: MANAGERS },
      delete: { description: 'Delete voicemail messages', roles: EVERYONE },
    },
  },
  {
    key: 'account_settings',
    label: 'Account Settings',
    category: 'client',
    actions: { view: { description: 'View account settings', roles: EVERYONE } },
    children: [
      {
        key: 'profile',
        label: 'Profile',
        actions: {
          view: { description: 'View profile settings card', roles: EVERYONE },
          edit: { description: 'Manage profile settings card', roles: EVERYONE },
        },
      },
      {
        key: 'account',
        label: 'Account',
        actions: {
          view: { description: 'View account settings card', roles: EVERYONE },
          edit: { description: 'Manage account settings card', roles: MANAGERS },
        },
      },
      {
        key: 'sites',
        label: 'Sites',
        actions: {
          view: { description: 'View sites settings card', roles: MANAGERS },
          edit: { description: 'Manage sites settings card', roles: MANAGERS },
          delete: { description: 'Delete sites from account settings', roles: MANAGERS },
        },
      },
    ],
  },
]

/** One account's phone system and people (the account workspace). */
export const ACCOUNT_WORKSPACE_PERMISSION_MODULES: PermissionModuleDef[] = [
  { key: 'users', label: 'Users', category: 'client', actions: crud('account users', MANAGERS) },
  {
    key: 'extensions',
    label: 'Extensions',
    category: 'client',
    actions: crud('extensions', MANAGERS),
    children: EXTENSION_TYPES.map((type) =>
      typeCard(
        EXTENSION_TYPE_PERMISSION_SEGMENTS[type],
        EXTENSION_TYPE_LABELS[type],
        `${lowerLabel(EXTENSION_TYPE_LABELS[type])} extensions`,
        MANAGERS
      )
    ),
  },
  {
    key: 'devices',
    label: 'Devices',
    category: 'client',
    actions: crud('devices', MANAGERS),
    children: DEVICE_TYPES.map((type) =>
      typeCard(type, DEVICE_TYPE_LABELS[type], `${lowerLabel(DEVICE_TYPE_LABELS[type])} devices`, MANAGERS)
    ),
  },
  { key: 'numbers', label: 'Numbers', category: 'client', actions: crud('phone numbers', MANAGERS) },
  { key: 'inbound_routes', label: 'Inbound Routes', category: 'admin', actions: crud('inbound routes', STAFF) },
  { key: 'outbound_routes', label: 'Outbound Routes', category: 'admin', actions: crud('outbound routes', STAFF) },
  { key: 'class_of_service', label: 'Class of Service', category: 'admin', actions: crud('classes of service', STAFF) },
  {
    key: 'trunks',
    label: 'Trunks',
    category: 'admin',
    actions: {
      view: { description: 'View SIP trunks', roles: STAFF },
      edit: { description: 'Create/update SIP trunks', roles: SUPER_ADMIN },
    },
  },
  { key: 'ivr', label: 'IVR', category: 'client', actions: crud('IVR menus', MANAGERS) },
  { key: 'ring_groups', label: 'Ring Groups', category: 'client', actions: crud('ring groups', MANAGERS) },
  { key: 'system_recordings', label: 'System Recordings', category: 'client', actions: crud('system recordings', MANAGERS) },
  { key: 'announcements', label: 'Announcements', category: 'client', actions: crud('announcements', MANAGERS) },
  { key: 'music_on_hold', label: 'Music on Hold', category: 'client', actions: crud('music on hold', MANAGERS) },
  {
    key: 'wakeup_calls',
    label: 'Wakeup Calls',
    category: 'client',
    actions: crud('wakeup calls', MANAGERS),
    restrictions: [
      {
        key: WAKEUP_CALL_SETTINGS_PERMISSION,
        label: 'Settings',
        description: 'Manage wakeup call settings',
        roles: MANAGERS,
      },
    ],
  },
  {
    key: 'billing',
    label: 'Billing',
    category: 'client',
    actions: {
      view: { description: 'View billing information', roles: MANAGERS },
      edit: { description: 'Manage billing settings', roles: OWNERS },
    },
  },
]

/** The platform console (staff only). */
export const CONSOLE_PERMISSION_MODULES: PermissionModuleDef[] = [
  {
    key: 'accounts',
    label: 'Accounts',
    category: 'admin',
    actions: {
      view: { description: 'View tenant accounts', roles: STAFF },
      edit: { description: 'Create/update tenant accounts', roles: STAFF },
      delete: { description: 'Delete tenant accounts', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'customer_users',
    label: 'Customer Users',
    category: 'admin',
    actions: {
      view: { description: 'View customer users across accounts', roles: STAFF },
      edit: { description: 'Change customer users and their accounts', roles: STAFF },
      delete: { description: 'Delete customer users', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'admins',
    label: 'Admins',
    category: 'admin',
    actions: {
      view: { description: 'View platform staff', roles: SUPER_ADMIN },
      edit: { description: 'Create and activate/deactivate staff', roles: SUPER_ADMIN },
      delete: { description: 'Delete platform staff', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'permissions',
    label: 'Permissions',
    category: 'admin',
    actions: {
      view: { description: 'View permissions page', roles: SUPER_ADMIN },
      edit: { description: 'Manage role and user permissions', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'asterisk_servers',
    label: 'Asterisk Servers',
    category: 'admin',
    actions: {
      view: { description: 'View Asterisk servers', roles: STAFF },
      edit: { description: 'Add, provision and configure servers', roles: STAFF },
      delete: { description: 'Delete servers and system trunks', roles: STAFF },
    },
  },
  {
    key: 'email_integration',
    label: 'Email Integration',
    category: 'admin',
    actions: {
      view: { description: 'View email integration', roles: STAFF },
      edit: { description: 'Manage email integration', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'yealink_provision',
    label: 'Yealink Provision',
    category: 'admin',
    actions: {
      view: { description: 'View Yealink provisioning', roles: STAFF },
      edit: { description: 'Manage Yealink provisioning', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'webphone_settings',
    label: 'Webphone',
    category: 'admin',
    actions: { view: { description: 'View webphone settings', roles: STAFF } },
  },
  {
    key: 'openai_integration',
    label: 'OpenAI Integration',
    category: 'admin',
    actions: {
      view: { description: 'View OpenAI integration', roles: STAFF },
      edit: { description: 'Manage OpenAI integration', roles: SUPER_ADMIN },
    },
  },
  {
    key: 'system_monitor',
    label: 'System Monitor',
    category: 'admin',
    actions: { view: { description: 'View system monitor', roles: SUPER_ADMIN } },
  },
]

export const PERMISSION_SECTIONS: { title: string; modules: PermissionModuleDef[] }[] = [
  { title: 'Customer App', modules: CUSTOMER_APP_PERMISSION_MODULES },
  { title: 'Account Workspace', modules: ACCOUNT_WORKSPACE_PERMISSION_MODULES },
  { title: 'Console', modules: CONSOLE_PERMISSION_MODULES },
]

export const ALL_PERMISSION_MODULES = PERMISSION_SECTIONS.flatMap((section) => section.modules)

/** The actions a module or child offers, in display order. */
export function permissionActions(actions: PermissionActionGrants): PermissionAction[] {
  return PERMISSION_ACTIONS.filter((action) => actions[action])
}

function actionDefinitions(prefix: string, actions: PermissionActionGrants, category: PermissionCategory) {
  return permissionActions(actions).map((action) => ({ key: `${prefix}.${action}`, category, ...actions[action]! }))
}

/** Every permission key in the catalog, flattened. */
export const PERMISSION_DEFINITIONS: PermissionDefinition[] = ALL_PERMISSION_MODULES.flatMap((module) => [
  ...actionDefinitions(module.key, module.actions, module.category),
  ...(module.children || []).flatMap((child) =>
    actionDefinitions(`${module.key}.${child.key}`, child.actions, module.category)
  ),
  ...(module.restrictions || []).map(({ key, description, roles }) => ({
    key,
    description,
    category: module.category,
    roles,
  })),
])

const PERMISSION_KEYS: ReadonlySet<string> = new Set(PERMISSION_DEFINITIONS.map((definition) => definition.key))

export function isPermissionKey(key: unknown): key is string {
  return typeof key === 'string' && PERMISSION_KEYS.has(key)
}

/** Roles whose grants can be edited (super admins always have everything). */
export const EDITABLE_PERMISSION_ROLES = ROLES.filter((role) => role !== 'super_admin')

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
const ACTION_LABELS: Record<string, string> = { view: 'View', edit: 'Edit', delete: 'Delete' }

export function getPermissionModuleLabel(permissionKey: string): string {
  const moduleKey = permissionKey.split('.')[0]
  return MODULE_LABELS.get(moduleKey) || moduleKey
}

/** "Fax View" for `extensions.fax.view`, "Edit" for `numbers.edit`. */
export function getPermissionDisplayLabel(permissionKey: string): string {
  const restrictionLabel = RESTRICTION_LABELS.get(permissionKey)
  if (restrictionLabel) return restrictionLabel

  const parts = permissionKey.split('.')
  if (parts.length >= 3) {
    const childLabel = CHILD_LABELS.get(`${parts[0]}.${parts[1]}`)
    if (childLabel) return `${childLabel} ${ACTION_LABELS[parts[2]] || parts[2]}`
  }

  const action = parts[1]
  return (action && ACTION_LABELS[action]) || action || permissionKey
}
