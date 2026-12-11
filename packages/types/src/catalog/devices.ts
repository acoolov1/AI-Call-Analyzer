import type { PermissionAction } from './permissions.ts'

export const DEVICE_TYPES = ['phone', 'ata'] as const

export type DeviceType = (typeof DEVICE_TYPES)[number]

export const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  phone: 'Phone',
  ata: 'ATA',
}

/** Anything that isn't an ATA is a phone. */
export function normalizeDeviceType(type: unknown): DeviceType {
  return type === 'ata' ? 'ata' : 'phone'
}

export function deviceTypePermissionKey(type: unknown, action: PermissionAction): string {
  return `devices.${normalizeDeviceType(type)}.${action}`
}
