'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { SquarePen, Trash } from 'lucide-react'
import { useUser } from '@/hooks/use-user'
import { useTenantAccountId } from '@/contexts/TenantScopeContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAdminSites } from '@/hooks/use-admin-sites'
import SiteOptions, { defaultSiteId } from '@/components/ui/SiteOptions'
import { useNumbersList, useCreateNumber, useUpdateNumber, useDeleteNumber } from '@/hooks/use-numbers'
import { useAsteriskExtensions } from '@/hooks/use-asterisk-extensions'
import {
  EXTENSION_TYPE_LABELS,
  PHONE_NUMBER_TYPES,
  PHONE_NUMBER_TYPE_LABELS,
  isOwnedPhoneNumberType,
  numberFitsExtension,
} from '@wisecall/types'
import type { DestinationType, PhoneNumber, PhoneNumberType } from '@wisecall/types'
import { formatPhoneNumber } from '@/lib/phone-numbers'
import { extensionLabel, sortByExtension } from '@/lib/extensions'
import { DESTINATION_OPTIONS, destinationLabel } from '@/lib/destinations'
import { apiErrorMessage } from '@/lib/api-errors'

interface NumberForm {
  number: string
  label: string
  siteId: string
  type: PhoneNumberType
  destType: DestinationType | ''
  extensionId: string
}

const emptyForm: NumberForm = { number: '', label: '', siteId: '', type: 'direct', destType: '', extensionId: '' }

const ROUTING_HINTS: Record<PhoneNumberType, string> = {
  main: 'Calls from this site’s extensions go out with this number unless the extension or route picks another. The primary site’s Main is the account default.',
  shared: 'A line like Sales or Support. Route it anywhere; extensions and outbound routes can also pick it as their caller ID.',
  direct: 'Calls to this number ring the extension, and it becomes the extension’s outbound caller ID.',
  toll_free: 'Where calls to this number go.',
  fax: 'Calls to this number ring the fax extension, and it becomes the fax extension’s caller ID.',
}

export default function NumbersView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const tenantAccountId = useTenantAccountId()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'numbers.view')
  const canEdit = hasPermission(myPermissions, 'numbers.edit')
  const canDelete = hasPermission(myPermissions, 'numbers.delete')
  const effectiveAccountId = tenantAccountId || currentUser?.accountId || null

  const { data: numbersData, isLoading, error: listError } = useNumbersList({ enabled: isAllowed })
  const { data: sites = [] } = useAdminSites(effectiveAccountId, { enabled: !!effectiveAccountId && isAllowed })
  const { data: extData } = useAsteriskExtensions({ enabled: isAllowed })
  const createMutation = useCreateNumber()
  const updateMutation = useUpdateNumber()
  const deleteMutation = useDeleteNumber()

  const extensions = useMemo(() => sortByExtension(extData?.extensions || []), [extData])
  const extensionById = useMemo(() => new Map(extensions.map((e) => [e.id, e])), [extensions])
  const siteName = useCallback((id: string | null) => sites.find((s) => s.id === id)?.name || null, [sites])
  const numbers = useMemo(
    () => [...(numbersData?.numbers || [])].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
    [numbersData]
  )

  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<PhoneNumber | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PhoneNumber | null>(null)
  const [form, setForm] = useState<NumberForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const primarySiteId = defaultSiteId(sites)
  const siteMain = (siteId: string) =>
    numbers.find((n) => n.type === 'main' && n.siteId === siteId && n.id !== editTarget?.id) || null
  const otherMain = form.siteId ? siteMain(form.siteId) : null
  const replacedOwned = isOwnedPhoneNumberType(form.type) && form.extensionId
    ? numbers.find((n) => isOwnedPhoneNumberType(n.type) && n.extensionId === form.extensionId && n.id !== editTarget?.id) || null
    : null
  const destinationExtensions = extensions.filter((e) => numberFitsExtension(form.type, e.type))

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) router.replace('/console/accounts')
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  const handleOpenCreate = useCallback(() => {
    const primaryHasMain = numbers.some((n) => n.type === 'main' && n.siteId === primarySiteId)
    setForm({ ...emptyForm, siteId: primarySiteId, type: primaryHasMain ? 'shared' : 'main' })
    setModalError(null)
    setIsCreating(true)
  }, [numbers, primarySiteId])

  const handleOpenEdit = useCallback((number: PhoneNumber) => {
    setForm({
      number: formatPhoneNumber(number.number),
      label: number.label,
      siteId: number.siteId || '',
      type: number.type,
      destType: number.destType || '',
      extensionId: number.extensionId || '',
    })
    setModalError(null)
    setEditTarget(number)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleTypeChange = useCallback((type: PhoneNumberType) => {
    setForm((prev) => {
      const ext = prev.destType === 'extension' ? extensionById.get(prev.extensionId) : null
      const destType = ext && numberFitsExtension(type, ext.type) ? 'extension'
        : prev.destType === 'hangup' && !isOwnedPhoneNumberType(type) ? 'hangup'
          : ''
      return {
        ...prev,
        type,
        siteId: type === 'main' ? prev.siteId || primarySiteId : prev.siteId,
        destType,
        extensionId: destType === 'extension' ? prev.extensionId : '',
      }
    })
  }, [extensionById, primarySiteId])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!form.number.trim()) {
      setModalError('Number is required.')
      return
    }
    if (form.destType === 'extension' && !form.extensionId) {
      setModalError('Select an extension.')
      return
    }

    setIsSaving(true)
    try {
      const params = {
        number: form.number.trim(),
        label: form.label.trim(),
        siteId: form.siteId || null,
        type: form.type,
        destType: form.destType || null,
        extensionId: form.destType === 'extension' ? form.extensionId : null,
      }
      const res = editTarget
        ? await updateMutation.mutateAsync({ id: editTarget.id, params })
        : await createMutation.mutateAsync(params)
      setNotification({
        type: res.warning ? 'info' : 'success',
        message: res.warning || `Number ${params.number} ${editTarget ? 'updated' : 'added'}.`,
      })
      handleCloseModal()
    } catch (e) {
      setModalError(apiErrorMessage(e, 'Failed to save number.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      const res = await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({
        type: res.warning ? 'info' : 'success',
        message: res.warning || `Number ${formatPhoneNumber(deleteTarget.number)} deleted.`,
      })
    } catch (e) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete number.') })
    }
  }, [deleteTarget, deleteMutation])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <div />
  }

  const showModal = isCreating || editTarget !== null
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load numbers.') : null
  const ringsLabel = (number: PhoneNumber) => {
    if (!number.destType) return null
    const ext = number.extensionId ? extensionById.get(number.extensionId) : null
    return destinationLabel(number.destType, ext ? extensionLabel(ext) : '')
  }
  const callerIdLabel = (number: PhoneNumber) =>
    [
      ...number.callerIdFor.extensions.map((e) => extensionLabel(e)),
      ...number.callerIdFor.routes.map((r) => r.name),
    ].join(', ')
  const deleteRings = deleteTarget?.destType === 'extension' ? ringsLabel(deleteTarget) : null
  const deleteCallerId = deleteTarget ? callerIdLabel(deleteTarget) : ''

  return (
    <>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Numbers</h1>
            <p className="page-subtitle">
              {numbersData ? `${numbers.length} number${numbers.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>New</button>}
          </div>
        </div>

        {notification && <div className={`notification ${notification.type}`}>{notification.message}</div>}
        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !numbersData ? (
          <div className="loading-state">Loading numbers...</div>
        ) : numbers.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No numbers found.</p>
            <p className="empty-hint">Add your company&apos;s phone numbers, then choose which extension each one rings.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Label</th>
                  <th>Type</th>
                  <th>Site</th>
                  <th>Incoming Calls</th>
                  <th>Caller ID For</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {numbers.map((number) => {
                  const rings = ringsLabel(number) || '\u2014'
                  const callerId = callerIdLabel(number) || '\u2014'
                  return (
                    <tr key={number.id}>
                      <td className="ext-number">{formatPhoneNumber(number.number)}</td>
                      <td className="text-cell" title={number.label}>{number.label || '\u2014'}</td>
                      <td className="text-cell">{PHONE_NUMBER_TYPE_LABELS[number.type]}</td>
                      <td className="text-cell">{siteName(number.siteId) || '\u2014'}</td>
                      <td className="text-cell" title={rings}>{rings}</td>
                      <td className="text-cell" title={callerId}>{callerId}</td>
                      <td>
                        <div className="actions-cell">
                          {canEdit && (
                            <button className="icon-action" onClick={() => handleOpenEdit(number)} title="Edit number">
                              <SquarePen size={13} />
                            </button>
                          )}
                          {canDelete && (
                            <button className="icon-action delete" onClick={() => setDeleteTarget(number)} disabled={deleteMutation.isPending} title="Delete number">
                              <Trash size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">{isCreating ? 'New Number' : `Edit Number ${formatPhoneNumber(editTarget?.number || '')}`}</h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Number *</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. +1 717 555 0100"
                value={form.number}
                onChange={(e) => setForm((prev) => ({ ...prev, number: e.target.value }))}
                autoFocus
              />
              <span className="field-hint">A 10-digit number is saved as a US/Canada number (+1). Include the country code for others.</span>
            </div>

            <div className="modal-field">
              <label>Label</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. Front desk"
                value={form.label}
                onChange={(e) => setForm((prev) => ({ ...prev, label: e.target.value }))}
              />
            </div>

            <div className="modal-field">
              <label>Site</label>
              <select
                className="text-input"
                value={form.siteId}
                onChange={(e) => setForm((prev) => ({ ...prev, siteId: e.target.value }))}
              >
                <SiteOptions sites={sites} noneLabel={form.type === 'main' ? undefined : 'No site'} />
              </select>
            </div>

            <div className="modal-field">
              <label>Type</label>
              <select
                className="text-input"
                value={form.type}
                onChange={(e) => handleTypeChange(e.target.value as PhoneNumberType)}
              >
                {PHONE_NUMBER_TYPES.map((type) => (
                  <option key={type} value={type} disabled={type === 'main' && !!otherMain && form.type !== 'main'}>
                    {type === 'main' && otherMain
                      ? `Main (currently ${formatPhoneNumber(otherMain.number)})`
                      : PHONE_NUMBER_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
              {otherMain && form.type === 'main' && (
                <span className="field-hint">
                  {siteName(form.siteId)} already has a Main number, {formatPhoneNumber(otherMain.number)}. One Main per site: change that one first or pick another site.
                </span>
              )}
            </div>

            {isOwnedPhoneNumberType(form.type) ? (
              <div className="modal-field">
                <label>{form.type === 'fax' ? 'Assigned to Fax Extension' : 'Assigned to Extension'}</label>
                <select
                  className="text-input"
                  value={form.extensionId}
                  onChange={(e) => setForm((prev) => ({ ...prev, destType: e.target.value ? 'extension' : '', extensionId: e.target.value }))}
                >
                  <option value="">Unassigned</option>
                  {destinationExtensions.map((ext) => (
                    <option key={ext.id} value={ext.id}>
                      {extensionLabel(ext)} — {EXTENSION_TYPE_LABELS[ext.type]}
                    </option>
                  ))}
                </select>
                <span className="field-hint">{ROUTING_HINTS[form.type]}</span>
                {replacedOwned && (
                  <span className="field-warning">
                    Extension {extensionById.get(form.extensionId)?.extension} already has {formatPhoneNumber(replacedOwned.number)}. Saving unassigns it.
                  </span>
                )}
              </div>
            ) : (
              <>
                <div className="modal-field">
                  <label>Incoming Calls Go To</label>
                  <select
                    className="text-input"
                    value={form.destType}
                    onChange={(e) => setForm((prev) => ({ ...prev, destType: e.target.value as NumberForm['destType'], extensionId: '' }))}
                  >
                    <option value="">Not routed</option>
                    {DESTINATION_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>{d.label}</option>
                    ))}
                  </select>
                  <span className="field-hint">{ROUTING_HINTS[form.type]}</span>
                </div>
                {form.destType === 'extension' && (
                  <div className="modal-field">
                    <label>Destination Extension</label>
                    <select
                      className="text-input"
                      value={form.extensionId}
                      onChange={(e) => setForm((prev) => ({ ...prev, extensionId: e.target.value }))}
                    >
                      <option value="">Select an extension...</option>
                      {destinationExtensions.map((ext) => (
                        <option key={ext.id} value={ext.id}>
                          {extensionLabel(ext)} — {EXTENSION_TYPE_LABELS[ext.type]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}

            {editTarget && (
              <div className="modal-field">
                <label>Used for Outbound Caller ID By</label>
                {callerIdLabel(editTarget) ? (
                  <ul className="usage-list">
                    {editTarget.callerIdFor.extensions.map((e) => (
                      <li key={e.id}>Extension {extensionLabel(e)}</li>
                    ))}
                    {editTarget.callerIdFor.routes.map((r) => (
                      <li key={r.id}>Outbound route {r.name}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="field-hint">Nothing uses this number as caller ID.</span>
                )}
              </div>
            )}

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>Cancel</button>
              {canEdit && (
                <button className="primary-btn" onClick={handleSave} disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Number</h2>
            <p className="modal-body">
              Are you sure you want to delete <strong>{formatPhoneNumber(deleteTarget.number)}</strong>?
              {deleteRings && <> Incoming calls to it will stop going to {deleteRings}.</>}
              {deleteCallerId && <> {deleteCallerId} will fall back to their default caller ID.</>}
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
        .notification.info { background: #e7f0fd; color: #1b4b91; border: 1px solid #b3cdf5; }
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
        .ext-number { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .text-cell { font-size: 12px; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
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
        .field-warning { display: block; font-size: 11px; color: #b35c00; margin-top: 4px; }
        .usage-list { margin: 0; padding-left: 18px; font-size: 13px; color: #37352f; line-height: 1.6; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </>
  )
}
