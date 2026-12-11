// The permission matrix as the API returns it. Definitions live in ./catalog/permissions.ts.

import type { PermissionCategory } from './catalog'

export interface PermissionEntry {
  id: string
  key: string
  description: string
  category: PermissionCategory
  createdAt?: string
}

export interface PermissionMatrix {
  permissions: PermissionEntry[]
  rolePermissions: Record<string, string[]>
}

export interface UserOverride {
  permissionId: string
  key: string
  description: string
  category: PermissionCategory
  granted: boolean
}
