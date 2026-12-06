'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { hasPermission, useMyPermissions, usePermissionsCatalog, useSaveRolePermissions } from '@/hooks/use-permissions'
import { ADMIN_PERMISSION_MODULES, CLIENT_PERMISSION_MODULES } from '@/lib/permission-definitions'
import type { PermissionModuleDef } from '@wisecall/types'

const ROLES = ['super_admin', 'admin', 'account_owner', 'account_admin', 'user'] as const
type Role = (typeof ROLES)[number]

const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  account_owner: 'Account Owner',
  account_admin: 'Account Admin',
  user: 'User',
}

const ALL_PERMISSION_MODULES = [...CLIENT_PERMISSION_MODULES, ...ADMIN_PERMISSION_MODULES]

function permKey(module: string, action: string) {
  return `${module}.${action}`
}

function childPermKey(module: string, child: string, action: string) {
  return `${module}.${child}.${action}`
}

function apiErrorMessage(error: any, fallback = 'Request failed.') {
  return error?.response?.data?.message || error?.response?.data?.error || error?.message || fallback
}

export default function PermissionsPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canViewPermissions = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'permissions.view') || hasPermission(myPermissions, 'permissions.edit')
  const canEditPermissions = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'permissions.edit')
  const { data: matrix, isLoading: matrixLoading } = usePermissionsCatalog({ enabled: !!currentUser && canViewPermissions })
  const saveRoleMutation = useSaveRolePermissions()

  const [selectedRole, setSelectedRole] = useState<Role>('account_owner')
  const [localGranted, setLocalGranted] = useState<Set<string>>(new Set())
  const [dirty, setDirty] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const permIdByKey = useMemo(() => {
    const map: Record<string, string> = {}
    if (matrix?.permissions) {
      for (const p of matrix.permissions) {
        map[p.key] = p.id
      }
    }
    return map
  }, [matrix])
  const moduleDefsByKey = useMemo(
    () => Object.fromEntries(ALL_PERMISSION_MODULES.map((module) => [module.key, module])),
    []
  )

  useEffect(() => {
    if (!matrix?.rolePermissions) return
    const keys = matrix.rolePermissions[selectedRole] || []
    setLocalGranted(new Set(keys))
    setDirty(false)
  }, [matrix, selectedRole])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !canViewPermissions) {
      router.replace('/home')
    }
  }, [status, isUserLoading, isPermsLoading, canViewPermissions, router])

  if (status === 'loading' || isUserLoading || isPermsLoading) return null
  if (status === 'unauthenticated') return null
  if (!canViewPermissions) return null

  const isLocked = selectedRole === 'super_admin' || !canEditPermissions

  function toggleRestriction(moduleKey: string, restrictionKey: string) {
    if (isLocked) return
    const next = new Set(localGranted)

    if (next.has(restrictionKey)) {
      next.delete(restrictionKey)
    } else {
      next.add(restrictionKey)
      next.add(permKey(moduleKey, 'view'))
    }

    setLocalGranted(next)
    setDirty(true)
  }

  function toggle(moduleKey: string, action: string) {
    if (isLocked) return
    const key = permKey(moduleKey, action)
    const next = new Set(localGranted)
    const moduleDef = moduleDefsByKey[moduleKey]

    if (next.has(key)) {
      next.delete(key)
      if (action === 'view') {
        next.delete(permKey(moduleKey, 'edit'))
        next.delete(permKey(moduleKey, 'delete'))
        for (const restriction of moduleDef?.restrictions || []) {
          next.delete(restriction.key)
        }
        for (const child of moduleDef?.children || []) {
          for (const childAction of child.actions) {
            next.delete(childPermKey(moduleKey, child.key, childAction))
          }
        }
      } else if (action === 'edit' || action === 'delete') {
        for (const child of moduleDef?.children || []) {
          if (child.actions.includes(action as 'edit' | 'delete')) {
            next.delete(childPermKey(moduleKey, child.key, action))
          }
        }
      }
    } else {
      next.add(key)
      if (action === 'edit' || action === 'delete') {
        next.add(permKey(moduleKey, 'view'))
      }
    }

    setLocalGranted(next)
    setDirty(true)
  }

  function toggleChild(moduleKey: string, childKey: string, action: 'view' | 'edit' | 'delete') {
    if (isLocked) return
    const key = childPermKey(moduleKey, childKey, action)
    const next = new Set(localGranted)

    if (next.has(key)) {
      next.delete(key)
      if (action === 'view') {
        next.delete(childPermKey(moduleKey, childKey, 'edit'))
        next.delete(childPermKey(moduleKey, childKey, 'delete'))
      }
    } else {
      next.add(key)
      next.add(permKey(moduleKey, 'view'))
      next.add(childPermKey(moduleKey, childKey, 'view'))
      if (action === 'edit') {
        next.add(permKey(moduleKey, 'edit'))
      }
      if (action === 'delete') {
        next.add(permKey(moduleKey, 'delete'))
      }
    }

    setLocalGranted(next)
    setDirty(true)
  }

  async function handleSave() {
    const ids = [...localGranted]
      .map((key) => permIdByKey[key])
      .filter(Boolean)
    try {
      await saveRoleMutation.mutateAsync({ role: selectedRole, permissionIds: ids })
      setDirty(false)
      setNotice({ type: 'success', message: `Permissions saved for ${ROLE_LABELS[selectedRole]}.` })
    } catch (error: any) {
      setNotice({ type: 'error', message: apiErrorMessage(error, 'Failed to save permissions.') })
    }
  }

  function handleReset() {
    if (!matrix?.rolePermissions) return
    const keys = matrix.rolePermissions[selectedRole] || []
    setLocalGranted(new Set(keys))
    setDirty(false)
  }

  const moduleSections: { title: string; modules: PermissionModuleDef[] }[] = [
    { title: 'Client-Facing Modules', modules: CLIENT_PERMISSION_MODULES },
    { title: 'Admin Modules', modules: ADMIN_PERMISSION_MODULES },
  ]

  return (
    <DashboardLayout>
      <div className="page-shell">
        <div className="page-header">
          <div>
            <h1 className="page-title">Permissions</h1>
            <p className="page-subtitle">
              Manage role-based access defaults. User-level overrides can be configured from each account&apos;s member edit modal.
            </p>
          </div>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.message}</div>}

        <div className="role-selector">
          {ROLES.map((role) => (
            <button
              key={role}
              type="button"
              className={`role-chip ${selectedRole === role ? 'role-chip-active' : ''} ${role === 'super_admin' ? 'role-chip-locked' : ''}`}
              onClick={() => setSelectedRole(role)}
            >
              {ROLE_LABELS[role]}
              {role === 'super_admin' && <span className="lock-badge">Locked</span>}
            </button>
          ))}
        </div>

        {matrixLoading ? (
          <div className="loading-state">Loading permissions...</div>
        ) : (
          <>
            {moduleSections.map((section) => (
              <div key={section.title} className="section-card">
                <div className="section-header">
                  <h2 className="section-title">{section.title}</h2>
                </div>
                <div className="table-shell">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Module</th>
                        <th className="action-col">View</th>
                        <th className="action-col">Edit</th>
                        <th className="action-col">Delete</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.modules.map((mod) => (
                        <Fragment key={mod.key}>
                          <tr>
                            <td className="module-name">{mod.label}</td>
                            {(['view', 'edit', 'delete'] as const).map((action) => (
                              <td key={action} className="action-col">
                                {mod.actions.includes(action) ? (
                                  <label className="toggle-control">
                                    <input
                                      type="checkbox"
                                      checked={localGranted.has(permKey(mod.key, action))}
                                      disabled={isLocked}
                                      onChange={() => toggle(mod.key, action)}
                                    />
                                    <span className="toggle-slider"></span>
                                  </label>
                                ) : (
                                  <span className="no-action">—</span>
                                )}
                              </td>
                            ))}
                          </tr>
                          {(mod.children || []).map((child) => (
                            <tr key={`${mod.key}.${child.key}`} className="child-row">
                              <td className="child-name">{child.label}</td>
                              {(['view', 'edit', 'delete'] as const).map((action) => (
                                <td key={action} className="action-col">
                                  {child.actions.includes(action) ? (
                                    <label className="toggle-control">
                                      <input
                                        type="checkbox"
                                        checked={localGranted.has(childPermKey(mod.key, child.key, action))}
                                        disabled={isLocked}
                                        onChange={() => toggleChild(mod.key, child.key, action)}
                                      />
                                      <span className="toggle-slider"></span>
                                    </label>
                                  ) : (
                                    <span className="no-action">—</span>
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                          {(mod.restrictions || []).map((restriction) => (
                            <tr key={restriction.key} className="restriction-row">
                              <td className="restriction-name">{restriction.label}</td>
                              <td className="action-col">
                                <label className="toggle-control">
                                  <input
                                    type="checkbox"
                                    checked={localGranted.has(restriction.key)}
                                    disabled={isLocked}
                                    onChange={() => toggleRestriction(mod.key, restriction.key)}
                                  />
                                  <span className="toggle-slider"></span>
                                </label>
                              </td>
                              <td className="action-col"><span className="no-action">—</span></td>
                              <td className="action-col"><span className="no-action">—</span></td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </>
        )}

        {dirty && !isLocked && (
          <div className="sticky-footer">
            <button type="button" className="ghost-btn" onClick={handleReset}>
              Reset Defaults
            </button>
            <button
              type="button"
              className="primary-btn"
              disabled={saveRoleMutation.isPending}
              onClick={handleSave}
            >
              {saveRoleMutation.isPending ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        )}
      </div>

      <style jsx>{`
        .page-shell {
          width: 100%;
          padding: 18px 32px 32px;
          font-family: inherit;
          display: grid;
          gap: 18px;
          padding-bottom: 80px;
        }
        .page-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
        }
        .page-title {
          font-size: 17px;
          font-weight: 600;
          color: #2f2f2f;
          margin: 0 0 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
          margin: 0;
        }
        .notice {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
        }
        .notice.success {
          background: #dbf5e0;
          color: #1a7f37;
          border: 1px solid #a3d9b1;
        }
        .notice.error {
          background: #fce8e6;
          color: #c0362c;
          border: 1px solid #f0b8b4;
        }

        /* Role Selector Chips */
        .role-selector {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }
        .role-chip {
          padding: 7px 16px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          color: #37352f;
          font-family: inherit;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          transition: all 0.12s ease;
        }
        .role-chip:hover:not(.role-chip-active) {
          background: #f7f6f3;
        }
        .role-chip-active {
          background: var(--app-accent);
          color: #fff;
          border-color: var(--app-accent);
        }
        .role-chip-locked.role-chip-active {
          background: #787774;
          border-color: #787774;
        }
        .lock-badge {
          font-size: 10px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          opacity: 0.8;
        }

        /* Section Cards */
        .section-card {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 20px 24px;
        }
        .section-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
          margin-bottom: 12px;
        }
        .section-title {
          margin: 0;
          font-size: 15px;
          font-weight: 600;
          color: #37352f;
        }

        /* Table */
        .table-shell {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: auto;
        }
        .data-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        .data-table th {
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
        .data-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          vertical-align: middle;
        }
        .data-table tbody tr:last-child td { border-bottom: none; }
        .data-table tbody tr:hover { background: #fafaf9; }
        .action-col {
          width: 100px;
          text-align: center;
        }
        .module-name {
          font-weight: 500;
        }
        .child-row td,
        .restriction-row td {
          background: #fcfcfb;
          border-bottom: 1px solid #f1f1ef;
        }
        .child-name {
          padding-left: 32px;
          font-size: 11px;
          font-weight: 400;
          color: #a1a09e;
          font-style: italic;
          letter-spacing: 0.2px;
        }
        .restriction-name {
          padding-left: 32px;
          font-size: 11px;
          font-weight: 400;
          color: #a1a09e;
          font-style: italic;
          letter-spacing: 0.2px;
        }
        .no-action {
          color: #d6d3d1;
          font-size: 14px;
        }

        /* Toggle */
        .toggle-control {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
        }
        .toggle-control input {
          position: absolute;
          opacity: 0;
          pointer-events: none;
        }
        .toggle-slider {
          position: relative;
          width: 40px;
          height: 22px;
          border-radius: 999px;
          background: #d6d3d1;
          transition: background 0.15s ease;
          flex: 0 0 40px;
        }
        .toggle-slider::after {
          content: '';
          position: absolute;
          top: 3px;
          left: 3px;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: #fff;
          transition: transform 0.15s ease;
          box-shadow: 0 1px 2px rgba(0,0,0,0.16);
        }
        .toggle-control input:checked + .toggle-slider {
          background: var(--app-accent);
        }
        .toggle-control input:checked + .toggle-slider::after {
          transform: translateX(18px);
        }
        .toggle-control input:disabled + .toggle-slider {
          opacity: 0.5;
          cursor: not-allowed;
        }

        /* Sticky Footer */
        .sticky-footer {
          position: fixed;
          bottom: 0;
          left: 240px;
          right: 0;
          display: flex;
          justify-content: flex-end;
          align-items: center;
          gap: 10px;
          padding: 14px 32px;
          background: #fff;
          border-top: 1px solid #e9e9e7;
          box-shadow: 0 -2px 8px rgba(0,0,0,0.06);
          z-index: 100;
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
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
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
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }

        .loading-state {
          padding: 28px 18px;
          color: #787774;
          font-size: 13px;
          text-align: center;
        }

        @media (max-width: 1024px) {
          .page-shell { padding: 16px; padding-bottom: 80px; }
          .sticky-footer { left: 0; }
        }
      `}</style>
    </DashboardLayout>
  )
}
