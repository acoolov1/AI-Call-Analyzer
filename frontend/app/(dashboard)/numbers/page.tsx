'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { PenSquare, Trash } from 'lucide-react'
import DashboardLayout from '@/components/DashboardLayout'
import FreepbxDestinationField from '@/components/FreepbxDestinationField'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAdminSites } from '@/hooks/use-admin-sites'
import {
  useNumbersList,
  useCreateNumber,
  useUpdateNumber,
  useDeleteNumber,
  type PhoneNumberRecord,
} from '@/hooks/use-numbers'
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

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try {
    return v ? JSON.stringify(v) : fallback
  } catch {
    return fallback
  }
}

const NUMBER_TYPES = [
  { value: 'primary', label: 'Primary' },
  { value: 'additional', label: 'Additional' },
] as const

interface NumberForm {
  number: string
  type: 'primary' | 'additional'
  siteId: string
  description: string
  destType: DestType
  destValue: string
}

const emptyForm: NumberForm = {
  number: '',
  type: 'additional',
  siteId: '',
  description: '',
  destType: '',
  destValue: '',
}

export default function NumbersPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { selectedAccountId } = useAdminUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'numbers.view')
  const canEdit = hasPermission(myPermissions, 'numbers.edit')
  const canDelete = hasPermission(myPermissions, 'numbers.delete')
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null

  const { data: numbersData, isLoading, error: listError } = useNumbersList()
  const { data: sites = [] } = useAdminSites(effectiveAccountId, { enabled: !!effectiveAccountId && isAllowed })
  const { data: extData } = useExtensionsList()
  const { data: rgData } = useRingGroupsList()
  const { data: annData } = useAnnouncementsList()
  const { data: ivrData } = useIvrList()
  const createMutation = useCreateNumber()
  const updateMutation = useUpdateNumber()
  const deleteMutation = useDeleteNumber()

  const extensionOptions = useMemo(() => {
    if (!extData?.extensions) return []
    return [...extData.extensions]
      .sort((a, b) => a.extensionId.localeCompare(b.extensionId, undefined, { numeric: true }))
      .map((extension) => ({
        value: extension.extensionId,
        label: `${extension.extensionId}${extension.name ? ' — ' + extension.name : ''}`,
      }))
  }, [extData])

  const ringGroupOptions = useMemo(() => {
    if (!rgData?.ringGroups) return []
    return [...rgData.ringGroups]
      .sort((a, b) => Number(a.groupNumber) - Number(b.groupNumber))
      .map((group) => ({
        value: String(group.groupNumber),
        label: `${group.groupNumber}${group.description ? ' — ' + group.description : ''}`,
      }))
  }, [rgData])

  const announcementOptions = useMemo(() => {
    if (!annData?.announcements) return []
    return [...annData.announcements]
      .sort((a, b) => Number(a.announcementId) - Number(b.announcementId))
      .map((announcement) => ({
        value: String(announcement.announcementId),
        label: `${announcement.announcementId}${announcement.description ? ' — ' + announcement.description : ''}`,
      }))
  }, [annData])

  const ivrOptions = useMemo(() => {
    if (!ivrData?.ivrs) return []
    return [...ivrData.ivrs]
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map((ivr) => ({
        value: ivr.id,
        label: `${ivr.id}${ivr.name ? ' — ' + ivr.name : ''}`,
      }))
  }, [ivrData])

  const numbers = useMemo(() => {
    if (!numbersData?.numbers) return []
    return [...numbersData.numbers]
      .map((number) => ({
        ...number,
        destinationLabel: resolveDestinationLabel(number.rawDestination || number.destinationLabel || '', {
          extensionOptions,
          ringGroupOptions,
          announcementOptions,
          ivrOptions,
        }) || null,
      }))
      .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
  }, [numbersData, extensionOptions, ringGroupOptions, announcementOptions, ivrOptions])

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<PhoneNumberRecord | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PhoneNumberRecord | null>(null)
  const [form, setForm] = useState<NumberForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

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
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) router.replace('/home')
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  const handleOpenCreate = useCallback(() => {
    setForm(emptyForm)
    setModalError(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((number: PhoneNumberRecord) => {
    const parsed = parseDestinationValue(number.rawDestination || '')
    setForm({
      number: number.number,
      type: number.type,
      siteId: number.siteId || '',
      description: number.description || '',
      destType: parsed.destType,
      destValue: parsed.destValue,
    })
    setModalError(null)
    setEditTarget(number)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!form.number.trim()) {
      setModalError('Number is required.')
      return
    }

    setIsSaving(true)
    try {
      const payload = {
        number: form.number.trim(),
        type: form.type,
        siteId: form.siteId || null,
        routeId: editTarget?.routeId || null,
        description: buildDestinationString(form.destType, form.destValue) ? (form.description.trim() || null) : null,
        destination: buildDestinationString(form.destType, form.destValue) || null,
      }

      if (isCreating) {
        await createMutation.mutateAsync(payload)
        setNotification({
          type: 'success',
          message: payload.destination
            ? `Number ${payload.number} saved and synchronized to FreePBX.`
            : `Number ${payload.number} saved as unassigned.`,
        })
      } else if (editTarget) {
        await updateMutation.mutateAsync({ id: editTarget.id, params: payload })
        setNotification({
          type: 'success',
          message: payload.destination
            ? `Number ${payload.number} updated and synchronized to FreePBX.`
            : `Number ${payload.number} updated and left unassigned.`,
        })
      }

      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save number.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Number ${deleteTarget.number} deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete number.') })
    }
  }, [deleteTarget, deleteMutation])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const showModal = isCreating || editTarget !== null
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load numbers.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Numbers</h1>
            <p className="page-subtitle">
              {numbersData ? `${numbersData.totalCount} number${numbersData.totalCount !== 1 ? 's' : ''}` : ''}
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
            <p className="empty-hint">Create your first number. Leave destination blank to keep it unassigned, or choose a destination to create its inbound route in FreePBX.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Type</th>
                  <th>Site</th>
                  <th>Description</th>
                  <th>Destination</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {numbers.map((number) => {
                  const description = number.description || '\u2014'
                  const destination = number.destinationLabel || '\u2014'

                  return (
                    <tr key={number.id}>
                      <td className="ext-number">{number.number}</td>
                      <td className="text-cell">{number.type === 'primary' ? 'Primary' : 'Additional'}</td>
                      <td className="text-cell">{number.siteName || '\u2014'}</td>
                      <td className="text-cell" title={description}>{description}</td>
                      <td className="text-cell" title={destination}>{destination}</td>
                      <td className="text-cell">
                        <span className={`status-badge ${number.isAssigned ? 'status-online' : 'status-offline'}`}>
                          {number.isAssigned ? 'Assigned' : 'Unassigned'}
                        </span>
                      </td>
                      <td>
                        <div className="actions-cell">
                          {canEdit && (
                            <button className="icon-action" onClick={() => handleOpenEdit(number)} title="Edit number">
                              <PenSquare size={13} />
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
            <h2 className="modal-title">{isCreating ? 'New Number' : `Edit Number ${editTarget?.number}`}</h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Number *</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. 18005551234"
                value={form.number}
                onChange={(e) => setForm((prev) => ({ ...prev, number: e.target.value }))}
                autoFocus
              />
            </div>

            <div className="modal-field">
              <label>Type</label>
              <select
                className="text-input"
                value={form.type}
                onChange={(e) => setForm((prev) => ({ ...prev, type: e.target.value as NumberForm['type'] }))}
              >
                {NUMBER_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Site</label>
              <select
                className="text-input"
                value={form.siteId}
                onChange={(e) => setForm((prev) => ({ ...prev, siteId: e.target.value }))}
              >
                <option value="">No site</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>{site.name}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Description</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. Main inbound line"
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              />
            </div>

            <FreepbxDestinationField
              label="Destination"
              valueLabel="Destination Target"
              destType={form.destType}
              destValue={form.destValue}
              extensionOptions={extensionOptions}
              ringGroupOptions={ringGroupOptions}
              announcementOptions={announcementOptions}
              ivrOptions={ivrOptions}
              onDestTypeChange={(value) => setForm((prev) => ({ ...prev, destType: value, destValue: '' }))}
              onDestValueChange={(value) => setForm((prev) => ({ ...prev, destValue: value }))}
            />
            <span className="field-hint">Leave destination blank to keep this number only in the database. Setting a destination creates or updates its blank-caller inbound route in FreePBX.</span>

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
              Are you sure you want to delete number <strong>{deleteTarget.number}</strong>? If it currently has a blank-caller inbound route in FreePBX, that route will be removed too.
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
        .text-cell { font-size: 12px; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
        .status-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 3px; font-size: 12px; font-weight: 400; letter-spacing: 0; white-space: nowrap; line-height: 1.4; border: none; }
        .status-badge.status-online { background-color: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .status-badge.status-offline { background-color: rgba(55, 53, 47, 0.09); color: #37352f; }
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
