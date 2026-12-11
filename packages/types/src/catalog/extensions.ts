import type { PermissionAction } from './permissions.ts'

export const EXTENSION_TYPES = ['user', 'department', 'common_area', 'room', 'fax'] as const

export type AsteriskExtensionType = (typeof EXTENSION_TYPES)[number]

export const EXTENSION_TYPE_LABELS: Record<AsteriskExtensionType, string> = {
  user: 'User',
  department: 'Department',
  common_area: 'Common Area',
  room: 'Room',
  fax: 'Fax',
}

/** The `extensions.<segment>.<action>` permission group for each type. */
export const EXTENSION_TYPE_PERMISSION_SEGMENTS: Record<AsteriskExtensionType, string> = {
  user: 'users',
  department: 'departments',
  common_area: 'common_area',
  room: 'rooms',
  fax: 'fax',
}

export function isExtensionType(value: unknown): value is AsteriskExtensionType {
  return (EXTENSION_TYPES as readonly unknown[]).includes(value)
}

/** Unknown types fall back to the user group. */
export function extensionTypePermissionKey(type: unknown, action: PermissionAction): string {
  const segment = EXTENSION_TYPE_PERMISSION_SEGMENTS[isExtensionType(type) ? type : 'user']
  return `extensions.${segment}.${action}`
}
