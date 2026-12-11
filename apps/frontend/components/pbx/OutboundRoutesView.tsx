'use client'

// -----------------------------------------------------------------------------------------
// Outbound Routes page — native Asterisk backend.
//
// The Outbound Routes UI (table + wide
// modal with dial patterns + ordered trunk failover) talks to the per-account Asterisk tenant. Native
// Asterisk dialplan: each pattern becomes `exten => _<prefix><match>` dialed to the ordered
// trunks; the dialed prefix is stripped and `prepend` concatenated. Per-extension access is
// handled by Class of Service (not per-route allowed-extensions), so that section is gone.
// -----------------------------------------------------------------------------------------

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskOutboundRoutes,
  useCreateAsteriskOutboundRoute,
  useUpdateAsteriskOutboundRoute,
  useDeleteAsteriskOutboundRoute,
} from '@/hooks/use-asterisk-outbound-routes'
import { useAsteriskTrunks } from '@/hooks/use-asterisk-trunks'
import { useNumbersList } from '@/hooks/use-numbers'
import { callerIdNumbers, formatPhoneNumber, phoneNumberLabel } from '@/lib/phone-numbers'
import type { AsteriskOutboundRoute, AsteriskOutboundRoutePattern } from '@wisecall/types'
import { SquarePen, Trash, Plus, X } from 'lucide-react'
import { apiErrorMessage } from '@/lib/api-errors'

type PatternForm = { prepend: string; prefix: string; matchPattern: string }
const emptyPattern: PatternForm = { prepend: '', prefix: '', matchPattern: '' }

const COMMON_PRESETS: { label: string; pattern: PatternForm }[] = [
  { label: '10-digit US (prepend 1)', pattern: { prefix: '', matchPattern: 'NXXNXXXXXX', prepend: '1' } },
  { label: '11-digit US', pattern: { prefix: '', matchPattern: '1NXXNXXXXXX', prepend: '' } },
  { label: '+1 US (E.164)', pattern: { prefix: '', matchPattern: '+1NXXNXXXXXX', prepend: '' } },
  { label: 'Emergency 911', pattern: { prefix: '', matchPattern: '911', prepend: '' } },
  { label: 'International 011.', pattern: { prefix: '', matchPattern: '011.', prepend: '' } },
]

interface RouteForm {
  name: string
  outboundNumberId: string
  patterns: PatternForm[]
  trunkIds: string[]
}

const emptyForm: RouteForm = { name: '', outboundNumberId: '', patterns: [{ ...emptyPattern }], trunkIds: [] }

function toPatternForm(p: AsteriskOutboundRoutePattern): PatternForm {
  return { prepend: p.prepend || '', prefix: p.prefix || '', matchPattern: p.matchPattern || '' }
}

export default function OutboundRoutesView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'outbound_routes.edit')
  const canDelete = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'outbound_routes.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'outbound_routes.view')
  const canViewNumbers = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'numbers.view')

  const { data: routeData, isLoading, error: listError } = useAsteriskOutboundRoutes({ enabled: isAllowed })
  const { data: trunkData } = useAsteriskTrunks({ enabled: isAllowed })
  const { data: numbersData } = useNumbersList({ enabled: isAllowed && canViewNumbers })
  const createMutation = useCreateAsteriskOutboundRoute()
  const updateMutation = useUpdateAsteriskOutboundRoute()
  const deleteMutation = useDeleteAsteriskOutboundRoute()

  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<AsteriskOutboundRoute | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskOutboundRoute | null>(null)
  const [form, setForm] = useState<RouteForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const routes = useMemo(() => {
    if (!routeData?.routes) return []
    return [...routeData.routes].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
  }, [routeData])
  const trunks = useMemo(() => trunkData?.trunks || [], [trunkData])
  const trunkName = useCallback((id: string) => trunks.find((t) => t.id === id)?.name || 'trunk', [trunks])
  const numbers = useMemo(() => numbersData?.numbers || [], [numbersData])
  const mainNumber = numbers.find((n) => n.type === 'main') || null
  const callerIdText = useCallback((route: AsteriskOutboundRoute) => {
    const number = numbers.find((n) => n.id === route.outboundNumberId) || mainNumber
    return number ? formatPhoneNumber(number.number) : '\u2014'
  }, [numbers, mainNumber])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleOpenCreate = useCallback(() => {
    setForm({ ...emptyForm, patterns: [{ ...emptyPattern }], trunkIds: [] })
    setModalError(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((route: AsteriskOutboundRoute) => {
    setForm({
      name: route.name,
      outboundNumberId: route.outboundNumberId || '',
      patterns: route.patterns.length > 0 ? route.patterns.map(toPatternForm) : [{ ...emptyPattern }],
      trunkIds: [...route.trunkIds],
    })
    setModalError(null)
    setEditTarget(route)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const addPattern = useCallback(() => setForm((p) => ({ ...p, patterns: [...p.patterns, { ...emptyPattern }] })), [])
  const removePattern = useCallback((idx: number) => {
    setForm((p) => {
      const next = p.patterns.filter((_, i) => i !== idx)
      return { ...p, patterns: next.length > 0 ? next : [{ ...emptyPattern }] }
    })
  }, [])
  const updatePattern = useCallback((idx: number, field: keyof PatternForm, value: string) => {
    setForm((p) => {
      const next = [...p.patterns]
      next[idx] = { ...next[idx], [field]: value }
      return { ...p, patterns: next }
    })
  }, [])
  const addPreset = useCallback((preset: PatternForm) => {
    setForm((p) => {
      const hasEmpty = p.patterns.length === 1 && !p.patterns[0].matchPattern
      if (hasEmpty) return { ...p, patterns: [{ ...preset }] }
      return { ...p, patterns: [...p.patterns, { ...preset }] }
    })
  }, [])
  const toggleTrunk = useCallback((trunkId: string) => {
    setForm((p) => {
      const has = p.trunkIds.includes(trunkId)
      return { ...p, trunkIds: has ? p.trunkIds.filter((t) => t !== trunkId) : [...p.trunkIds, trunkId] }
    })
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!form.name.trim()) { setModalError('Route name is required.'); return }
    const validPatterns = form.patterns.filter((p) => p.matchPattern.trim())
    if (validPatterns.length === 0) { setModalError('At least one dial pattern is required.'); return }
    if (form.trunkIds.length === 0) { setModalError('Select at least one trunk.'); return }

    setIsSaving(true)
    try {
      const payload = {
        name: form.name.trim(),
        ...(canViewNumbers ? { outboundNumberId: form.outboundNumberId || null } : {}),
        patterns: validPatterns.map((p) => ({ prepend: p.prepend.trim(), prefix: p.prefix.trim(), matchPattern: p.matchPattern.trim() })),
        trunkIds: form.trunkIds,
      }
      if (isCreating) {
        const res = await createMutation.mutateAsync(payload)
        setNotification({ type: res.warning ? 'info' : 'success', message: res.warning || `Outbound route "${form.name}" created.` })
      } else if (editTarget) {
        const res = await updateMutation.mutateAsync({ id: editTarget.id, input: payload })
        setNotification({ type: res.warning ? 'info' : 'success', message: res.warning || `Outbound route "${form.name}" updated.` })
      }
      handleCloseModal()
    } catch (e) {
      setModalError(apiErrorMessage(e, 'Failed to save route.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, canViewNumbers, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Outbound route "${deleteTarget.name}" deleted.` })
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
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load outbound routes.') : null

  return (
    <>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Outbound Routes</h1>
            <p className="page-subtitle">
              {routeData ? `${routeData.routes.length} route${routeData.routes.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>New</button>}
          </div>
        </div>

        {notification && <div className={`notification ${notification.type}`}>{notification.message}</div>}
        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !routeData ? (
          <div className="loading-state">Loading outbound routes...</div>
        ) : routes.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No outbound routes found.</p>
            <p className="empty-hint">Create your first outbound route to send calls out through your trunks.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Name</th>
                  {canViewNumbers && <th>Caller ID</th>}
                  <th>Patterns</th>
                  <th>Trunks</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((route) => (
                  <tr key={route.id}>
                    <td className="ext-number">{route.name}</td>
                    {canViewNumbers && <td className="text-cell">{callerIdText(route)}</td>}
                    <td className="text-cell">{route.patterns.length} pattern{route.patterns.length !== 1 ? 's' : ''}</td>
                    <td className="text-cell">
                      {route.trunkIds.length > 0 ? route.trunkIds.map(trunkName).join(' \u2192 ') : '\u2014'}
                    </td>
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
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{isCreating ? 'New Outbound Route' : 'Edit Outbound Route'}</h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Route Name *</label>
              <input type="text" className="text-input" placeholder="e.g. Main outbound" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} autoFocus />
            </div>

            {canViewNumbers && (
              <div className="modal-field">
                <label>Caller ID</label>
                <select className="text-input" value={form.outboundNumberId} onChange={(e) => setForm((p) => ({ ...p, outboundNumberId: e.target.value }))}>
                  <option value="">{mainNumber ? `Company Main (${formatPhoneNumber(mainNumber.number)})` : 'Company Main (not set)'}</option>
                  {callerIdNumbers(numbers).map((n) => (
                    <option key={n.id} value={n.id}>{phoneNumberLabel(n)}</option>
                  ))}
                </select>
                <span className="field-hint">Caller ID for calls on this route. An extension with a direct number or its own caller ID uses that instead.</span>
              </div>
            )}

            <div className="section-divider"><span>Dial Patterns</span></div>
            <div className="preset-row">
              <span className="preset-label">Quick add:</span>
              {COMMON_PRESETS.map((p, i) => (
                <button key={i} type="button" className="preset-btn" onClick={() => addPreset(p.pattern)}>{p.label}</button>
              ))}
            </div>
            <div className="patterns-header">
              <div className="pat-col">Prepend</div>
              <div className="pat-col">Prefix</div>
              <div className="pat-col pat-col-wide">Match Pattern</div>
              <div className="pat-col-action"></div>
            </div>
            {form.patterns.map((pat, idx) => (
              <div key={idx} className="pattern-row">
                <input className="text-input pat-input" placeholder="e.g. 1" value={pat.prepend} onChange={(e) => updatePattern(idx, 'prepend', e.target.value)} />
                <input className="text-input pat-input" placeholder="e.g. 9" value={pat.prefix} onChange={(e) => updatePattern(idx, 'prefix', e.target.value)} />
                <input className="text-input pat-input pat-input-wide" placeholder="e.g. NXXNXXXXXX" value={pat.matchPattern} onChange={(e) => updatePattern(idx, 'matchPattern', e.target.value)} />
                <button type="button" className="icon-action delete pat-remove" onClick={() => removePattern(idx)} title="Remove pattern">
                  <X size={14} />
                </button>
              </div>
            ))}
            <button type="button" className="add-row-btn" onClick={addPattern}>
              <Plus size={14} /> Add Pattern
            </button>
            <span className="field-hint">Prefix is dialed then stripped before sending; Prepend is added to the front of the dialed number.</span>

            <div className="section-divider"><span>Trunk Priority</span></div>
            {trunks.length === 0 ? (
              <p className="empty-hint">No trunks available. Configure trunks in the Trunks page.</p>
            ) : (
              <div className="trunk-selector">
                {trunks.map((t) => {
                  const selected = form.trunkIds.includes(t.id)
                  return (
                    <button key={t.id} type="button" className={`trunk-chip ${selected ? 'trunk-chip-selected' : ''}`} onClick={() => toggleTrunk(t.id)}>
                      {t.name}{t.scope === 'system' ? ' (shared)' : ''}
                      {selected && <span className="trunk-order">{form.trunkIds.indexOf(t.id) + 1}</span>}
                    </button>
                  )
                })}
              </div>
            )}
            <span className="field-hint">Click to toggle. Order indicates failover priority.</span>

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
            <h2 className="modal-title">Delete Outbound Route</h2>
            <p className="modal-body">
              Are you sure you want to delete outbound route <strong>{deleteTarget.name}</strong>? This cannot be undone.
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
        .actions-cell { display: flex; align-items: center; justify-content: center; gap: 1px; }
        .icon-action { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #5f5e59; cursor: pointer; transition: background 0.15s, color 0.15s; }
        .icon-action:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .icon-action.delete:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .icon-action:disabled { opacity: 0.35; cursor: not-allowed; }

        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 480px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-wide { width: 640px; }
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

        .preset-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; align-items: center; }
        .preset-label { font-size: 11px; color: #787774; margin-right: 2px; }
        .preset-btn { padding: 3px 8px; border: 1px solid #e9e9e7; background: #fafaf9; border-radius: 4px; font-size: 11px; cursor: pointer; color: #37352f; font-family: inherit; }
        .preset-btn:hover { background: var(--app-accent-soft-bg); color: var(--app-accent); border-color: var(--app-accent); }

        .patterns-header { display: flex; gap: 6px; padding: 0 0 4px; }
        .pat-col { font-size: 10px; font-weight: 600; color: #787774; text-transform: uppercase; letter-spacing: 0.3px; width: 90px; flex-shrink: 0; }
        .pat-col-wide { flex: 1; min-width: 0; }
        .pat-col-action { width: 28px; flex-shrink: 0; }
        .pattern-row { display: flex; gap: 6px; margin-bottom: 6px; align-items: center; }
        .pat-input { width: 90px; flex-shrink: 0; padding: 7px 8px; font-size: 12px; }
        .pat-input-wide { flex: 1; min-width: 0; width: auto; }
        .pat-remove { flex-shrink: 0; }
        .add-row-btn { display: flex; align-items: center; gap: 4px; padding: 5px 10px; border: 1px dashed #d7d5d1; background: none; border-radius: 6px; font-size: 12px; cursor: pointer; color: #787774; font-family: inherit; margin-top: 4px; }
        .add-row-btn:hover { border-color: var(--app-accent); color: var(--app-accent); }

        .trunk-selector { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
        .trunk-chip { padding: 5px 10px; border: 1px solid #e9e9e7; background: #fff; border-radius: 6px; font-size: 12px; cursor: pointer; color: #37352f; font-family: inherit; display: flex; align-items: center; gap: 6px; }
        .trunk-chip:hover { border-color: var(--app-accent); }
        .trunk-chip-selected { background: var(--app-accent-soft-bg); border-color: var(--app-accent); color: var(--app-accent); }
        .trunk-order { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: var(--app-accent); color: #fff; font-size: 10px; font-weight: 600; }

        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </>
  )
}
