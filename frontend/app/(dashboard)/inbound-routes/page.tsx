'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import FreepbxDestinationField from '@/components/FreepbxDestinationField'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useInboundRoutesList,
  useCreateInboundRoute,
  useUpdateInboundRoute,
  useDeleteInboundRoute,
  type InboundRoute,
} from '@/hooks/use-inbound-routes'
import { useExtensionsList } from '@/hooks/use-extensions'
import { useRingGroupsList } from '@/hooks/use-ring-groups'
import { useAnnouncementsList } from '@/hooks/use-announcements'
import { useIvrList } from '@/hooks/use-ivr'
import {
  buildDestinationString,
  parseDestinationValue,
  resolveDestinationLabel,
  type DestType,
} from '@/lib/freepbx-destination'
import { PenSquare, Trash } from 'lucide-react'
import AsteriskInboundRoutesView from './AsteriskInboundRoutesView'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'

/**
 * Route entry for Inbound Routes. FreePBX accounts keep the existing FreepbxInboundRoutesView
 * (below, unchanged); native-Asterisk accounts get the Asterisk-backed view. Platform is read
 * scope-aware so a super-admin viewing another account branches on the SELECTED account.
 */
export default function InboundRoutesPage() {
  const { data: platform, isLoading } = useResolvedPbxPlatform()
  if (isLoading && !platform) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (platform === 'asterisk') {
    return <AsteriskInboundRoutesView />
  }
  return <FreepbxInboundRoutesView />
}

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

interface RouteForm {
  extension: string
  cidnum: string
  description: string
  destType: DestType
  destValue: string
}

const emptyForm: RouteForm = { extension: '', cidnum: '', description: '', destType: '', destValue: '' }

function FreepbxInboundRoutesView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'inbound_routes.edit')
  const canDelete = hasPermission(myPermissions, 'inbound_routes.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'inbound_routes.view')

  const { data: routeData, isLoading, error: listError } = useInboundRoutesList()
  const { data: extData } = useExtensionsList()
  const { data: rgData } = useRingGroupsList()
  const { data: annData } = useAnnouncementsList()
  const { data: ivrData } = useIvrList()
  const createMutation = useCreateInboundRoute()
  const updateMutation = useUpdateInboundRoute()
  const deleteMutation = useDeleteInboundRoute()

  const extensionOptions = useMemo(() => {
    if (!extData?.extensions) return []
    return [...extData.extensions]
      .sort((a, b) => a.extensionId.localeCompare(b.extensionId, undefined, { numeric: true }))
      .map(e => ({ value: e.extensionId, label: `${e.extensionId}${e.name ? ' — ' + e.name : ''}` }))
  }, [extData])

  const ringGroupOptions = useMemo(() => {
    if (!rgData?.ringGroups) return []
    return [...rgData.ringGroups]
      .sort((a, b) => Number(a.groupNumber) - Number(b.groupNumber))
      .map(rg => ({ value: String(rg.groupNumber), label: `${rg.groupNumber}${rg.description ? ' — ' + rg.description : ''}` }))
  }, [rgData])

  const announcementOptions = useMemo(() => {
    if (!annData?.announcements) return []
    return [...annData.announcements]
      .sort((a, b) => Number(a.announcementId) - Number(b.announcementId))
      .map(a => ({ value: String(a.announcementId), label: `${a.announcementId}${a.description ? ' — ' + a.description : ''}` }))
  }, [annData])

  const ivrOptions = useMemo(() => {
    if (!ivrData?.ivrs) return []
    return [...ivrData.ivrs]
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map(ivr => ({ value: ivr.id, label: `${ivr.id}${ivr.name ? ' — ' + ivr.name : ''}` }))
  }, [ivrData])

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<InboundRoute | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<InboundRoute | null>(null)
  const [form, setForm] = useState<RouteForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const routes = useMemo(() => {
    if (!routeData?.routes) return []
    return [...routeData.routes]
      .map((route) => ({
        ...route,
        destination: resolveDestinationLabel(route.rawDestination || route.destination, {
          extensionOptions,
          ringGroupOptions,
          announcementOptions,
          ivrOptions,
        }),
      }))
      .sort((a, b) => a.extension.localeCompare(b.extension))
  }, [routeData, extensionOptions, ringGroupOptions, announcementOptions, ivrOptions])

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

  const handleOpenEdit = useCallback((route: InboundRoute) => {
    const parsed = parseDestinationValue(route.rawDestination || route.destination)
    setForm({
      extension: route.extension,
      cidnum: route.cidnum,
      description: route.description,
      destType: parsed.destType,
      destValue: parsed.destValue,
    })
    setModalError(null)
    setEditTarget(route)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    const destination = buildDestinationString(form.destType, form.destValue)
    if (!destination) {
      setModalError('Please select a destination.')
      return
    }

    setIsSaving(true)
    try {
      if (isCreating) {
        await createMutation.mutateAsync({
          extension: form.extension.trim() || undefined,
          cidnum: form.cidnum.trim() || undefined,
          description: form.description.trim() || undefined,
          destination,
        })
        setNotification({ type: 'success', message: `Inbound route ${form.extension.trim() || 'Any'} created.` })
      } else if (editTarget) {
        await updateMutation.mutateAsync({
          routeId: editTarget.id,
          params: {
            extension: form.extension.trim(),
            cidnum: form.cidnum.trim(),
            description: form.description.trim(),
            destination,
          },
        })
        setNotification({ type: 'success', message: `Inbound route ${form.extension.trim() || 'Any'} updated.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save route.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Inbound route ${deleteTarget.extension || 'Any'} deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete route.') })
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
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load inbound routes.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Inbound Routes</h1>
            <p className="page-subtitle">
              {routeData ? `${routeData.totalCount} route${routeData.totalCount !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>New</button>}
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>{notification.message}</div>
        )}
        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !routeData ? (
          <div className="loading-state">Loading inbound routes...</div>
        ) : routes.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No inbound routes found.</p>
            <p className="empty-hint">Create your first inbound route or check your FreePBX GraphQL credentials.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>DID Number</th>
                  <th>Caller ID</th>
                  <th>Description</th>
                  <th>Destination</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((route) => (
                  <tr key={route.id}>
                    <td className="ext-number">{route.extension || 'Any'}</td>
                    <td className="text-cell">{route.cidnum || 'Any'}</td>
                    <td className="text-cell">{route.description || '\u2014'}</td>
                    <td className="text-cell">{route.destination || '\u2014'}</td>
                    <td>
                      <div className="actions-cell">
                        {canEdit && (
                          <button className="icon-action" onClick={() => handleOpenEdit(route)} title="Edit route">
                            <PenSquare size={13} />
                          </button>
                        )}
                        {canDelete && (
                          <button className="icon-action delete" onClick={() => setDeleteTarget(route)} disabled={deleteMutation.isPending} title="Delete route">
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
            <h2 className="modal-title">
              {isCreating ? 'New Inbound Route' : `Edit Inbound Route`}
            </h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>DID Number</label>
              <input
                type="text"
                className="text-input"
                value={form.extension}
                onChange={(e) => setForm((p) => ({ ...p, extension: e.target.value }))}
                autoFocus
                placeholder="e.g. 18005551234 (blank = Any DID)"
              />
            </div>

            <div className="modal-field">
              <label>Caller ID Number</label>
              <input type="text" className="text-input" placeholder="e.g. 5551234 (blank = Any)" value={form.cidnum} onChange={(e) => setForm(p => ({ ...p, cidnum: e.target.value }))} />
              <span className="field-hint">Filter by incoming caller ID number</span>
            </div>

            <div className="modal-field">
              <label>Description</label>
              <input type="text" className="text-input" placeholder="e.g. Main inbound line" value={form.description} onChange={(e) => setForm(p => ({ ...p, description: e.target.value }))} />
            </div>

            <FreepbxDestinationField
              label="Destination"
              required
              valueLabel="Destination Target"
              destType={form.destType}
              destValue={form.destValue}
              extensionOptions={extensionOptions}
              ringGroupOptions={ringGroupOptions}
              announcementOptions={announcementOptions}
              ivrOptions={ivrOptions}
              onDestTypeChange={(value) => setForm((p) => ({ ...p, destType: value, destValue: '' }))}
              onDestValueChange={(value) => setForm((p) => ({ ...p, destValue: value }))}
            />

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
            <h2 className="modal-title">Delete Inbound Route</h2>
            <p className="modal-body">
              Are you sure you want to delete inbound route <strong>{deleteTarget.extension || 'Any'}</strong>
              {deleteTarget.description ? ` (${deleteTarget.description})` : ''}? This cannot be undone.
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
        .ext-number { font-weight: 600; font-variant-numeric: tabular-nums; }
        .text-cell { font-size: 12px; white-space: nowrap; max-width: 300px; overflow: hidden; text-overflow: ellipsis; }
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
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </DashboardLayout>
  )
}
