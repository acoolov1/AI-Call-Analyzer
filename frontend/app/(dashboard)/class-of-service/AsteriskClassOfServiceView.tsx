'use client'

// -----------------------------------------------------------------------------------------
// Class of Service page — native Asterisk backend (no FreePBX equivalent).
//
// A class of service is a dialplan context that `include`s the base internal context plus the
// outbound routes the class allows. Each extension points at one class (Extensions modal); the
// default class allows ALL routes and cannot be deleted or have its membership edited. Custom
// classes allow a chosen, ordered subset of outbound routes.
// -----------------------------------------------------------------------------------------

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskCos,
  useCreateAsteriskCos,
  useUpdateAsteriskCos,
  useDeleteAsteriskCos,
} from '@/hooks/use-asterisk-cos'
import { useAsteriskOutboundRoutes } from '@/hooks/use-asterisk-outbound-routes'
import type { AsteriskCos } from '@/lib/asterisk'
import { PenSquare, Trash } from 'lucide-react'

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

interface CosForm {
  name: string
  routeIds: string[]
}

const emptyForm: CosForm = { name: '', routeIds: [] }

export default function AsteriskClassOfServiceView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'class_of_service.edit')
  const canDelete = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'class_of_service.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'class_of_service.view')

  const { data: cosData, isLoading, error: listError } = useAsteriskCos({ enabled: isAllowed })
  const { data: routeData } = useAsteriskOutboundRoutes({ enabled: isAllowed })
  const createMutation = useCreateAsteriskCos()
  const updateMutation = useUpdateAsteriskCos()
  const deleteMutation = useDeleteAsteriskCos()

  const classes = useMemo(() => {
    if (!cosData?.classes) return []
    return [...cosData.classes].sort((a, b) => (a.isDefault === b.isDefault ? a.name.localeCompare(b.name) : a.isDefault ? -1 : 1))
  }, [cosData])
  const routes = useMemo(() => routeData?.routes || [], [routeData])
  const routeName = useCallback((id: string) => routes.find((r) => r.id === id)?.name || 'route', [routes])

  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<AsteriskCos | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskCos | null>(null)
  const [form, setForm] = useState<CosForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleOpenCreate = useCallback(() => {
    setForm(emptyForm)
    setModalError(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((cos: AsteriskCos) => {
    setForm({ name: cos.name, routeIds: [...cos.routeIds] })
    setModalError(null)
    setEditTarget(cos)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const toggleRoute = useCallback((routeId: string) => {
    setForm((p) => {
      const has = p.routeIds.includes(routeId)
      return { ...p, routeIds: has ? p.routeIds.filter((r) => r !== routeId) : [...p.routeIds, routeId] }
    })
  }, [])

  const editingDefault = Boolean(editTarget?.isDefault)

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!form.name.trim()) { setModalError('Class name is required.'); return }

    setIsSaving(true)
    try {
      if (isCreating) {
        const res = await createMutation.mutateAsync({ name: form.name.trim(), routeIds: form.routeIds })
        setNotification({ type: res.warning ? 'info' : 'success', message: res.warning || `Class "${form.name}" created.` })
      } else if (editTarget) {
        // The default class membership is implicit (all routes); only its name is editable.
        const input = editTarget.isDefault ? { name: form.name.trim() } : { name: form.name.trim(), routeIds: form.routeIds }
        const res = await updateMutation.mutateAsync({ id: editTarget.id, input })
        setNotification({ type: res.warning ? 'info' : 'success', message: res.warning || `Class "${form.name}" updated.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save class.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Class "${deleteTarget.name}" deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete class.') })
    }
  }, [deleteTarget, deleteMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])
  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isAllowed && !isPermsLoading) router.replace('/home')
  }, [status, isUserLoading, isAllowed, isPermsLoading, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const showModal = isCreating || editTarget !== null
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load classes of service.') : null

  const routeSummary = (cos: AsteriskCos) => {
    if (cos.isDefault) return 'All routes'
    if (!cos.routeIds.length) return 'No routes'
    return cos.routeIds.map(routeName).join(', ')
  }

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Class of Service</h1>
            <p className="page-subtitle">
              {cosData ? `${classes.length} class${classes.length !== 1 ? 'es' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>New</button>}
          </div>
        </div>

        {notification && <div className={`notification ${notification.type}`}>{notification.message}</div>}
        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !cosData ? (
          <div className="loading-state">Loading classes of service...</div>
        ) : classes.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No classes of service found.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Allowed Routes</th>
                  <th style={{ width: 90 }}>Default</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {classes.map((cos) => (
                  <tr key={cos.id}>
                    <td className="ext-number">{cos.name}</td>
                    <td className="text-cell">{routeSummary(cos)}</td>
                    <td className="text-cell">{cos.isDefault ? <span className="badge">Default</span> : '\u2014'}</td>
                    <td>
                      <div className="actions-cell">
                        {canEdit && (
                          <button className="icon-action" onClick={() => handleOpenEdit(cos)} title="Edit class">
                            <PenSquare size={13} />
                          </button>
                        )}
                        {canDelete && !cos.isDefault && (
                          <button className="icon-action delete" onClick={() => setDeleteTarget(cos)} disabled={deleteMutation.isPending} title="Delete class">
                            <Trash size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{isCreating ? 'New Class of Service' : 'Edit Class of Service'}</h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Class Name *</label>
              <input type="text" className="text-input" placeholder="e.g. International" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} autoFocus />
            </div>

            <div className="section-divider"><span>Allowed Outbound Routes</span></div>
            {editingDefault ? (
              <p className="empty-hint">The default class allows all outbound routes and its membership cannot be edited.</p>
            ) : routes.length === 0 ? (
              <p className="empty-hint">No outbound routes yet. Create routes first to assign them to a class.</p>
            ) : (
              <>
                <div className="route-selector">
                  {routes.map((r) => {
                    const selected = form.routeIds.includes(r.id)
                    return (
                      <button key={r.id} type="button" className={`route-chip ${selected ? 'route-chip-selected' : ''}`} onClick={() => toggleRoute(r.id)}>
                        {r.name}
                      </button>
                    )
                  })}
                </div>
                <span className="field-hint">Extensions on this class can only dial out through the selected routes.</span>
              </>
            )}

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>Cancel</button>
              <button className="primary-btn" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Class of Service</h2>
            <p className="modal-body">
              Are you sure you want to delete <strong>{deleteTarget.name}</strong>? Extensions on this class will fall back to the default class. This cannot be undone.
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
        .ext-container { width: 100%; padding: 18px 32px 32px; font-family: inherit; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; }
        .header-actions { display: flex; gap: 10px; flex-shrink: 0; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .primary-btn { padding: 8px 18px; background: var(--app-accent); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .notification { padding: 10px 16px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
        .notification.success { background: #dbf5e0; color: #1a7f37; border: 1px solid #a3d9b1; }
        .notification.info { background: #e7f0fd; color: #1b4b91; border: 1px solid #b3cdf5; }
        .notification.error { background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .loading-state { text-align: center; padding: 48px 0; color: #787774; font-size: 14px; }
        .empty-state { text-align: center; padding: 48px 0; color: #787774; }
        .empty-state p { margin: 0 0 6px; font-size: 14px; }
        .empty-hint { font-size: 13px; color: #a5a5a0; }
        .table-wrap { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: auto; }
        .ext-table { width: 100%; border-collapse: collapse; font-size: 13px; font-family: inherit; }
        .ext-table th { text-align: left; padding: 10px 14px; font-weight: 600; color: #787774; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e9e9e7; background: #fafaf9; white-space: nowrap; }
        .ext-table td { padding: 10px 14px; border-bottom: 1px solid #f1f1ef; color: #37352f; }
        .ext-table tbody tr:last-child td { border-bottom: none; }
        .ext-table tbody tr:hover { background: #fafaf9; }
        .ext-number { font-weight: 600; }
        .text-cell { font-size: 12px; }
        .badge { display: inline-flex; padding: 2px 8px; border-radius: 3px; font-size: 12px; background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .actions-cell { display: flex; align-items: center; justify-content: center; gap: 1px; }
        .icon-action { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #5f5e59; cursor: pointer; transition: background 0.15s, color 0.15s; }
        .icon-action:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .icon-action.delete:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .icon-action:disabled { opacity: 0.35; cursor: not-allowed; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 480px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-small { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { font-size: 14px; color: #37352f; line-height: 1.6; margin: 0 0 20px; }
        .modal-field { margin-bottom: 16px; }
        .modal-field label { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .text-input { width: 100%; border: 1px solid #e9e9e7; border-radius: 7px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .text-input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }
        .field-hint { display: block; font-size: 11px; color: #a5a5a0; margin-top: 4px; }
        .section-divider { display: flex; align-items: center; gap: 12px; margin: 20px 0 16px; color: #787774; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
        .section-divider::before, .section-divider::after { content: ''; flex: 1; height: 1px; background: #e9e9e7; }
        .route-selector { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
        .route-chip { padding: 5px 10px; border: 1px solid #e9e9e7; background: #fff; border-radius: 6px; font-size: 12px; cursor: pointer; color: #37352f; font-family: inherit; }
        .route-chip:hover { border-color: var(--app-accent); }
        .route-chip-selected { background: var(--app-accent-soft-bg); border-color: var(--app-accent); color: var(--app-accent); }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </DashboardLayout>
  )
}
