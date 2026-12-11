'use client'

// -----------------------------------------------------------------------------------------
// Inbound Routes page — native Asterisk backend.
//
// The Inbound Routes UI (table + modal)
// talks to the per-account Asterisk tenant. Destinations are limited to an extension or hangup (native
// Asterisk Goto / Hangup), and a DID is required (specific DIDs merge into the trunk landing
// contexts and win over the catch-all).
// -----------------------------------------------------------------------------------------

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskInboundRoutes,
  useCreateAsteriskInboundRoute,
  useUpdateAsteriskInboundRoute,
  useDeleteAsteriskInboundRoute,
} from '@/hooks/use-asterisk-inbound-routes'
import { useAsteriskExtensions } from '@/hooks/use-asterisk-extensions'
import { PHONE_NUMBER_TYPE_LABELS, type AsteriskInboundRoute, type DestinationType, type NumberInboundRoute } from '@wisecall/types'
import { SquarePen, Trash } from 'lucide-react'
import { apiErrorMessage } from '@/lib/api-errors'
import { DESTINATION_OPTIONS, destinationLabel as describeDestination } from '@/lib/destinations'
import { formatPhoneNumber } from '@/lib/phone-numbers'

interface RouteForm {
  did: string
  cid: string
  description: string
  destType: DestinationType
  destValue: string
}

const emptyForm: RouteForm = { did: '', cid: '', description: '', destType: 'extension', destValue: '' }

export default function InboundRoutesView() {
  const { status } = useSession()
  const router = useRouter()
  const { accountId } = useParams<{ accountId: string }>()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'inbound_routes.edit')
  const canDelete = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'inbound_routes.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'inbound_routes.view')

  const { data: routeData, isLoading, error: listError } = useAsteriskInboundRoutes({ enabled: isAllowed })
  const { data: extData } = useAsteriskExtensions({ enabled: isAllowed })
  const createMutation = useCreateAsteriskInboundRoute()
  const updateMutation = useUpdateAsteriskInboundRoute()
  const deleteMutation = useDeleteAsteriskInboundRoute()

  const extensionOptions = useMemo(() => {
    if (!extData?.extensions) return []
    return [...extData.extensions]
      .sort((a, b) => a.extension.localeCompare(b.extension, undefined, { numeric: true }))
      .map((e) => ({ value: e.extension, label: `${e.extension}${e.displayName ? ' \u2014 ' + e.displayName : ''}` }))
  }, [extData])

  const extLabel = useCallback(
    (num: string) => extensionOptions.find((o) => o.value === num)?.label || num,
    [extensionOptions]
  )

  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<AsteriskInboundRoute | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskInboundRoute | null>(null)
  const [form, setForm] = useState<RouteForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const routes = useMemo(() => {
    if (!routeData?.routes) return []
    return [...routeData.routes].sort((a, b) => a.did.localeCompare(b.did, undefined, { numeric: true }))
  }, [routeData])

  const numberRoutes = useMemo(() => {
    if (!routeData?.numberRoutes) return []
    return [...routeData.numberRoutes].sort((a, b) => a.did.localeCompare(b.did, undefined, { numeric: true }))
  }, [routeData])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const destinationLabel = useCallback(
    (route: AsteriskInboundRoute | NumberInboundRoute) => describeDestination(route.destType, extLabel(route.destValue)),
    [extLabel]
  )

  const handleOpenCreate = useCallback(() => {
    setForm(emptyForm)
    setModalError(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((route: AsteriskInboundRoute) => {
    setForm({
      did: route.did,
      cid: route.cid,
      description: route.description,
      destType: route.destType,
      destValue: route.destValue,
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
    if (!form.did.trim()) { setModalError('A DID number is required.'); return }
    if (form.destType === 'extension' && !form.destValue) { setModalError('Select a destination extension.'); return }

    setIsSaving(true)
    try {
      const payload = {
        did: form.did.trim(),
        cid: form.cid.trim(),
        description: form.description.trim(),
        destType: form.destType,
        destValue: form.destType === 'extension' ? form.destValue : '',
      }
      if (isCreating) {
        const res = await createMutation.mutateAsync(payload)
        setNotification({ type: res.warning ? 'info' : 'success', message: res.warning || `Inbound route ${form.did} created.` })
      } else if (editTarget) {
        const res = await updateMutation.mutateAsync({ id: editTarget.id, input: payload })
        setNotification({ type: res.warning ? 'info' : 'success', message: res.warning || `Inbound route ${form.did} updated.` })
      }
      handleCloseModal()
    } catch (e) {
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
      setNotification({ type: 'success', message: `Inbound route ${deleteTarget.did} deleted.` })
    } catch (e) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete route.') })
    }
  }, [deleteTarget, deleteMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])
  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isAllowed && !isPermsLoading) router.replace('/console/accounts')
  }, [status, isUserLoading, isAllowed, isPermsLoading, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <div />
  }

  const showModal = isCreating || editTarget !== null
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load inbound routes.') : null

  return (
    <>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Inbound Routes</h1>
            <p className="page-subtitle">
              {routeData
                ? `${routeData.routes.length} route${routeData.routes.length !== 1 ? 's' : ''}` +
                  (numberRoutes.length ? ` \u00b7 ${numberRoutes.length} from numbers` : '')
                : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>New</button>}
          </div>
        </div>

        {notification && <div className={`notification ${notification.type}`}>{notification.message}</div>}
        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !routeData ? (
          <div className="loading-state">Loading inbound routes...</div>
        ) : routes.length === 0 && numberRoutes.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No inbound routes found.</p>
            <p className="empty-hint">Create your first inbound route to send a DID to an extension.</p>
          </div>
        ) : (
          <>
            {routes.length > 0 && (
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
                        <td className="ext-number">{route.did}</td>
                        <td className="text-cell">{route.cid || 'Any'}</td>
                        <td className="text-cell">{route.description || '\u2014'}</td>
                        <td className="text-cell">{destinationLabel(route)}</td>
                        <td>
                          <div className="actions-cell">
                            {canEdit && (
                              <button className="icon-action" onClick={() => handleOpenEdit(route)} title="Edit route">
                                <SquarePen size={13} />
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

            {numberRoutes.length > 0 && (
              <section className="number-routes">
                <div className="section-head">
                  <h2 className="section-title">From Numbers</h2>
                  <p className="section-hint">
                    Routes your phone numbers create. Read-only here; change them on the{' '}
                    <Link href={`/console/accounts/${accountId}/numbers`} className="section-link">Numbers</Link> page.
                  </p>
                </div>
                <div className="table-wrap">
                  <table className="ext-table">
                    <thead>
                      <tr>
                        <th>DID Number</th>
                        <th>Number</th>
                        <th>Type</th>
                        <th>Destination</th>
                      </tr>
                    </thead>
                    <tbody>
                      {numberRoutes.map((route) => (
                        <tr key={route.numberId}>
                          <td className="ext-number">{route.did}</td>
                          <td className="text-cell">
                            {formatPhoneNumber(route.number)}
                            {route.label ? ` \u00b7 ${route.label}` : ''}
                          </td>
                          <td className="text-cell">{PHONE_NUMBER_TYPE_LABELS[route.type]}</td>
                          <td className="text-cell">{destinationLabel(route)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{isCreating ? 'New Inbound Route' : 'Edit Inbound Route'}</h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>DID Number *</label>
              <input
                type="text"
                className="text-input"
                value={form.did}
                onChange={(e) => setForm((p) => ({ ...p, did: e.target.value }))}
                autoFocus
                placeholder="e.g. 18005551234"
              />
              <span className="field-hint">The number your provider delivers for this line.</span>
            </div>

            <div className="modal-field">
              <label>Caller ID Number</label>
              <input type="text" className="text-input" placeholder="e.g. 5551234 (blank = Any)" value={form.cid} onChange={(e) => setForm((p) => ({ ...p, cid: e.target.value }))} />
              <span className="field-hint">Filter by incoming caller ID number (optional).</span>
            </div>

            <div className="modal-field">
              <label>Description</label>
              <input type="text" className="text-input" placeholder="e.g. Main inbound line" value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
            </div>

            <div className="modal-field">
              <label>Destination *</label>
              <select
                className="text-input"
                value={form.destType}
                onChange={(e) => setForm((p) => ({ ...p, destType: e.target.value as DestinationType, destValue: '' }))}
              >
                {DESTINATION_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
            </div>

            {form.destType === 'extension' && (
              <div className="modal-field">
                <label>Destination Extension</label>
                <select
                  className="text-input"
                  value={form.destValue}
                  onChange={(e) => setForm((p) => ({ ...p, destValue: e.target.value }))}
                >
                  <option value="">Select an extension...</option>
                  {extensionOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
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
            <h2 className="modal-title">Delete Inbound Route</h2>
            <p className="modal-body">
              Are you sure you want to delete inbound route <strong>{deleteTarget.did}</strong>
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
        .ext-number { font-weight: 600; font-variant-numeric: tabular-nums; }
        .text-cell { font-size: 12px; white-space: nowrap; max-width: 300px; overflow: hidden; text-overflow: ellipsis; }
        .table-wrap + .number-routes { margin-top: 28px; }
        .section-head { margin-bottom: 10px; }
        .section-title { font-size: 14px; font-weight: 600; color: #37352f; margin: 0 0 2px; }
        .section-hint { font-size: 12px; color: #787774; margin: 0; }
        .section-hint :global(.section-link) { color: var(--app-accent); text-decoration: none; }
        .section-hint :global(.section-link:hover) { text-decoration: underline; }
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
    </>
  )
}
