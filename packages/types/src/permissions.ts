// Permission definitions and the permission matrix.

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

export interface PermissionEntry {
  id: string
  key: string
  description: string
  category: 'client' | 'admin'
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
  category: 'client' | 'admin'
  granted: boolean
}
