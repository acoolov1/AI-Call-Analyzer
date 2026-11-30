'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useIvrList,
  useCreateIvr,
  useUpdateIvr,
  useDeleteIvr,
  type Ivr,
} from '@/hooks/use-ivr'
import { useExtensionsList } from '@/hooks/use-extensions'
import { useRingGroupsList } from '@/hooks/use-ring-groups'
import { useAnnouncementsList } from '@/hooks/use-announcements'
import { useRecordingsList } from '@/hooks/use-recordings'
import { PenSquare, Trash, Plus, X } from 'lucide-react'

const DEST_TYPES = [
  { value: 'extensions', label: 'Extensions' },
  { value: 'ring-groups', label: 'Ring Groups' },
  { value: 'announcements', label: 'Announcements' },
  { value: 'ivr', label: 'IVR' },
  { value: 'custom', label: 'Other (Raw)' },
] as const
type DestType = typeof DEST_TYPES[number]['value'] | ''

interface IvrFormEntry {
  selection: string
  destType: DestType
  destValue: string
  ivrRet: boolean
}

interface IvrForm {
  name: string
  description: string
  announcement: string
  directdial: string
  invalidLoops: string
  invalidRetryRecording: string
  invalidAppendAnnounce: boolean
  invalidIvrRet: boolean
  invalidRecording: string
  invalidDestType: DestType
  invalidDestValue: string
  timeoutTime: string
  timeoutRetryRecording: string
  timeoutAppendAnnounce: boolean
  timeoutIvrRet: boolean
  timeoutRecording: string
  timeoutDestType: DestType
  timeoutDestValue: string
  timeoutLoops: string
  entries: IvrFormEntry[]
}

const emptyForm: IvrForm = {
  name: '', description: '', announcement: '0', directdial: 'ext-local',
  invalidLoops: '3', invalidRetryRecording: '0', invalidAppendAnnounce: false, invalidIvrRet: false,
  invalidRecording: '0', invalidDestType: '', invalidDestValue: '',
  timeoutTime: '10', timeoutRetryRecording: '0', timeoutAppendAnnounce: false, timeoutIvrRet: false,
  timeoutRecording: '0', timeoutDestType: '', timeoutDestValue: '', timeoutLoops: '3',
  entries: []
}

function buildDestinationString(destType: DestType, destValue: string): string {
  if (destType === 'extensions' && destValue) return `from-did-direct,${destValue},1`
  if (destType === 'ring-groups' && destValue) return `ext-group,${destValue},1`
  if (destType === 'announcements' && destValue) return `app-announcement-${destValue},s,1`
  if (destType === 'ivr' && destValue) return `ivr-${destValue},s,1`
  if (destType === 'custom' && destValue) return destValue
  return ''
}

function parseDestinationConnection(dest: string): { destType: DestType; destValue: string } {
  if (!dest) return { destType: '', destValue: '' }
  const extMatch = dest.match(/^from-did-direct,(\d+),1$/)
  if (extMatch) return { destType: 'extensions', destValue: extMatch[1] }
  const rgMatch = dest.match(/^ext-group,(\d+),1$/)
  if (rgMatch) return { destType: 'ring-groups', destValue: rgMatch[1] }
  const annMatch = dest.match(/^app-announcement-(\d+),s,1$/)
  if (annMatch) return { destType: 'announcements', destValue: annMatch[1] }
  const ivrMatch = dest.match(/^ivr-(.+),s,1$/)
  if (ivrMatch) return { destType: 'ivr', destValue: ivrMatch[1].trim() }
  return { destType: 'custom', destValue: dest }
}

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v =
    e?.response?.data?.error ??
    e?.response?.data?.message ??
    e?.message ??
    null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try {
    return v ? JSON.stringify(v) : fallback
  } catch {
    return fallback
  }
}

export default function IvrPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'ivr.edit')
  const canDelete = hasPermission(myPermissions, 'ivr.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'ivr.view')

  const { data: ivrData, isLoading, error: listError } = useIvrList()
  const createMutation = useCreateIvr()
  const updateMutation = useUpdateIvr()
  const deleteMutation = useDeleteIvr()

  const { data: extData } = useExtensionsList()
  const { data: rgData } = useRingGroupsList()
  const { data: annData } = useAnnouncementsList()
  const { data: recData } = useRecordingsList()
  const extensionOptions = useMemo(() => {
    if (!extData?.extensions) return []
    return [...extData.extensions]
      .sort((a, b) => a.extensionId.localeCompare(b.extensionId, undefined, { numeric: true }))
      .map((e) => ({ value: e.extensionId, label: `${e.extensionId}${e.name ? ' — ' + e.name : ''}` }))
  }, [extData])
  const ringGroupOptions = useMemo(() => {
    if (!rgData?.ringGroups) return []
    return [...rgData.ringGroups]
      .sort((a, b) => Number(a.groupNumber) - Number(b.groupNumber))
      .map((rg) => ({ value: String(rg.groupNumber), label: `${rg.groupNumber}${rg.description ? ' — ' + rg.description : ''}` }))
  }, [rgData])
  const announcementOptions = useMemo(() => {
    if (!annData?.announcements) return []
    return [...annData.announcements]
      .sort((a, b) => Number(a.announcementId) - Number(b.announcementId))
      .map((a) => ({ value: String(a.announcementId), label: `${a.announcementId}${a.description ? ' — ' + a.description : ''}` }))
  }, [annData])
  const recordingOptions = useMemo(() => {
    if (!recData?.recordings) return []
    return recData.recordings.map((r: any) => ({
      value: String(r.id),
      label: r.displayname || r.name || `Recording ${r.id}`,
    }))
  }, [recData])

  const ivrs = useMemo(() => {
    const list = (ivrData?.ivrs || []) as Ivr[]
    return list.slice().sort((a, b) => Number(a.id) - Number(b.id))
  }, [ivrData])
  const ivrOptions = useMemo(() => {
    return ivrs.map((ivr) => ({ value: ivr.id, label: `${ivr.id}${ivr.name ? ' — ' + ivr.name : ''}` }))
  }, [ivrs])

  const destOptionsMap = useMemo(() => ({
    extensions: { options: extensionOptions, placeholder: 'Select extension…' },
    'ring-groups': { options: ringGroupOptions, placeholder: 'Select ring group…' },
    announcements: { options: announcementOptions, placeholder: 'Select announcement…' },
    ivr: { options: ivrOptions, placeholder: 'Select IVR…' },
  } as Record<string, { options: Array<{ value: string; label: string }>; placeholder: string }>), [extensionOptions, ringGroupOptions, announcementOptions, ivrOptions])

  const [editTarget, setEditTarget] = useState<Ivr | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Ivr | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [form, setForm] = useState<IvrForm>(emptyForm)
  const [isSaving, setIsSaving] = useState(false)

  const showModal = isCreating || editTarget !== null

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleOpenCreate = useCallback(() => {
    setForm({ ...emptyForm, entries: [] })
    setModalError(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((ivr: Ivr) => {
    const parsedTimeout = parseDestinationConnection(ivr.timeoutDestination || '')
    const parsedInvalid = parseDestinationConnection(ivr.invalidDestination || '')
    setModalError(null)
    setForm({
      name: ivr.name || '',
      description: ivr.description || '',
      announcement: String(ivr.announcement ?? '0'),
      directdial: ivr.directdial || 'ext-local',
      invalidLoops: String(ivr.invalidLoops ?? '3'),
      invalidRetryRecording: String(ivr.invalidRetryRecording ?? '0'),
      invalidAppendAnnounce: Boolean(ivr.invalidAppendAnnounce),
      invalidIvrRet: Boolean(ivr.invalidIvrRet),
      invalidRecording: String(ivr.invalidRecording ?? '0'),
      invalidDestType: parsedInvalid.destType,
      invalidDestValue: parsedInvalid.destValue,
      timeoutTime: String(ivr.timeoutTime ?? '10'),
      timeoutRetryRecording: String(ivr.timeoutRetryRecording ?? '0'),
      timeoutAppendAnnounce: Boolean(ivr.timeoutAppendAnnounce),
      timeoutIvrRet: Boolean(ivr.timeoutIvrRet),
      timeoutRecording: String(ivr.timeoutRecording ?? '0'),
      timeoutDestType: parsedTimeout.destType,
      timeoutDestValue: parsedTimeout.destValue,
      timeoutLoops: String(ivr.timeoutLoops ?? '3'),
      entries: (ivr.entries || []).map((e) => {
        const parsed = parseDestinationConnection(e.dest || '')
        return {
          selection: e.selection,
          destType: parsed.destType,
          destValue: parsed.destValue,
          ivrRet: Boolean(e.ivrRet),
        }
      }),
    })
    setEditTarget(ivr)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleAddEntry = useCallback(() => {
    setForm((p) => ({ ...p, entries: [...p.entries, { selection: '', destType: '', destValue: '', ivrRet: false }] }))
  }, [])

  const handleRemoveEntry = useCallback((idx: number) => {
    setForm((p) => ({ ...p, entries: p.entries.filter((_, i) => i !== idx) }))
  }, [])

  const handleEntryChange = useCallback((idx: number, field: 'selection' | 'destType' | 'destValue' | 'ivrRet', value: string | boolean) => {
    setForm((p) => ({
      ...p,
      entries: p.entries.map((e, i) => i === idx ? { ...e, [field]: value } : e),
    }))
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!form.name.trim()) {
      setModalError('Name is required.')
      return
    }
    const timeoutDestination = buildDestinationString(form.timeoutDestType, form.timeoutDestValue)
    const invalidDestination = buildDestinationString(form.invalidDestType, form.invalidDestValue)
    if (form.timeoutDestType && !timeoutDestination) {
      setModalError('Please select a valid timeout destination.')
      return
    }
    if (form.invalidDestType && !invalidDestination) {
      setModalError('Please select a valid invalid destination.')
      return
    }

    const normalizedEntries = []
    for (const entry of form.entries) {
      const selection = entry.selection.trim()
      if (!selection) continue
      const dest = buildDestinationString(entry.destType, entry.destValue)
      if (!dest) {
        setModalError(`Please select a destination for IVR entry "${selection}".`)
        return
      }
      normalizedEntries.push({ selection, dest, ivrRet: Boolean(entry.ivrRet) })
    }

    setIsSaving(true)
    try {
      const params = {
        name: form.name.trim(),
        description: form.description.trim(),
        announcement: Number(form.announcement) || 0,
        directdial: form.directdial,
        invalidLoops: Number(form.invalidLoops),
        invalidRetryRecording: Number(form.invalidRetryRecording) || 0,
        invalidAppendAnnounce: form.invalidAppendAnnounce,
        invalidIvrRet: form.invalidIvrRet,
        invalidRecording: Number(form.invalidRecording) || 0,
        invalidDestination,
        timeoutTime: Number(form.timeoutTime),
        timeoutRetryRecording: Number(form.timeoutRetryRecording) || 0,
        timeoutAppendAnnounce: form.timeoutAppendAnnounce,
        timeoutIvrRet: form.timeoutIvrRet,
        timeoutRecording: Number(form.timeoutRecording) || 0,
        timeoutDestination,
        timeoutLoops: Number(form.timeoutLoops),
        entries: normalizedEntries,
      }

      if (isCreating) {
        await createMutation.mutateAsync(params)
        setNotification({ type: 'success', message: `IVR "${form.name}" created successfully.` })
      } else if (editTarget) {
        await updateMutation.mutateAsync({ ivrId: editTarget.id, params })
        setNotification({ type: 'success', message: `IVR "${form.name}" updated.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save IVR.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `IVR "${deleteTarget.name}" deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete IVR.') })
    }
  }, [deleteTarget, deleteMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) router.replace('/home')
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load IVR menus.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">IVR</h1>
            <p className="page-subtitle">
              {ivrData ? `${ivrs.length} IVR${ivrs.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>
              New
            </button>}
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>
            {notification.message}
          </div>
        )}

        {errorMsg && (
          <div className="notification error">{errorMsg}</div>
        )}

        {isLoading && !ivrData ? (
          <div className="loading-state">Loading IVR menus...</div>
        ) : ivrs.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No IVR menus found.</p>
            <p className="empty-hint">Create your first IVR menu to get started.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Description</th>
                  <th>Entries</th>
                  <th>Timeout</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {ivrs.map((ivr) => (
                  <tr key={ivr.id}>
                    <td className="ext-number">{ivr.id}</td>
                    <td className="text-cell">{ivr.name || '\u2014'}</td>
                    <td className="text-cell">{ivr.description || '\u2014'}</td>
                    <td>{(ivr.entries || []).length} {(ivr.entries || []).length === 1 ? 'entry' : 'entries'}</td>
                    <td>{ivr.timeoutTime}s</td>
                    <td>
                      <div className="actions-cell">
                        {canEdit && <button
                          className="icon-action"
                          onClick={() => handleOpenEdit(ivr)}
                          title="Edit IVR"
                        >
                          <PenSquare size={13} />
                        </button>}
                        {canDelete && <button
                          className="icon-action delete"
                          onClick={() => setDeleteTarget(ivr)}
                          disabled={deleteMutation.isPending}
                          title="Delete IVR"
                        >
                          <Trash size={13} />
                        </button>}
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
              {isCreating ? 'New IVR' : `Edit IVR ${editTarget?.name}`}
            </h2>

            {modalError && (
              <div className="notification error" style={{ marginBottom: 12 }}>
                {modalError}
              </div>
            )}

            <div className="modal-field">
              <label>Name *</label>
              <input
                type="text"
                className="text-input"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                autoFocus
              />
            </div>

            <div className="modal-field">
              <label>Description</label>
              <input
                type="text"
                className="text-input"
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              />
            </div>

            <div className="modal-field">
              <label>Announcement</label>
              <select className="text-input" value={form.announcement} onChange={(e) => setForm((p) => ({ ...p, announcement: e.target.value }))}>
                <option value="0">None</option>
                {recordingOptions.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Direct Dial</label>
              <select className="text-input" value={form.directdial} onChange={(e) => setForm((p) => ({ ...p, directdial: e.target.value }))}>
                <option value="ext-local">Extensions</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>

            <div className="section-divider"><span>Invalid</span></div>

            <div className="modal-field">
              <label>Invalid Retries</label>
              <input type="number" className="text-input" value={form.invalidLoops} onChange={(e) => setForm((p) => ({ ...p, invalidLoops: e.target.value }))} />
            </div>

            <div className="modal-field">
              <label>Invalid Retry Recording</label>
              <select className="text-input" value={form.invalidRetryRecording} onChange={(e) => setForm((p) => ({ ...p, invalidRetryRecording: e.target.value }))}>
                <option value="0">None</option>
                {recordingOptions.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, invalidAppendAnnounce: !p.invalidAppendAnnounce }))}>
              <input type="checkbox" checked={form.invalidAppendAnnounce} readOnly />
              <span>Append Announcement to Invalid</span>
            </div>

            <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, invalidIvrRet: !p.invalidIvrRet }))}>
              <input type="checkbox" checked={form.invalidIvrRet} readOnly />
              <span>Return on Invalid</span>
            </div>

            <div className="modal-field">
              <label>Invalid Recording</label>
              <select className="text-input" value={form.invalidRecording} onChange={(e) => setForm((p) => ({ ...p, invalidRecording: e.target.value }))}>
                <option value="0">None</option>
                {recordingOptions.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Invalid Destination</label>
              <select className="text-input" value={form.invalidDestType} onChange={(e) => setForm((p) => ({ ...p, invalidDestType: e.target.value as DestType, invalidDestValue: '' }))}>
                <option value="">Select…</option>
                {DEST_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
              {form.invalidDestType === 'custom' ? (
                <input type="text" className="text-input dest-value" placeholder="e.g. app-blackhole,hangup,1" value={form.invalidDestValue} onChange={(e) => setForm((p) => ({ ...p, invalidDestValue: e.target.value }))} />
              ) : destOptionsMap[form.invalidDestType] ? (
                <select className="text-input dest-value" value={form.invalidDestValue} onChange={(e) => setForm((p) => ({ ...p, invalidDestValue: e.target.value }))}>
                  <option value="">{destOptionsMap[form.invalidDestType].placeholder}</option>
                  {destOptionsMap[form.invalidDestType].options.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : null}
            </div>

            <div className="section-divider"><span>Timeout</span></div>

            <div className="modal-field">
              <label>Timeout (seconds)</label>
              <input type="number" className="text-input" value={form.timeoutTime} onChange={(e) => setForm((p) => ({ ...p, timeoutTime: e.target.value }))} />
            </div>

            <div className="modal-field">
              <label>Timeout Retries</label>
              <input type="number" className="text-input" value={form.timeoutLoops} onChange={(e) => setForm((p) => ({ ...p, timeoutLoops: e.target.value }))} />
            </div>

            <div className="modal-field">
              <label>Timeout Retry Recording</label>
              <select className="text-input" value={form.timeoutRetryRecording} onChange={(e) => setForm((p) => ({ ...p, timeoutRetryRecording: e.target.value }))}>
                <option value="0">None</option>
                {recordingOptions.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, timeoutAppendAnnounce: !p.timeoutAppendAnnounce }))}>
              <input type="checkbox" checked={form.timeoutAppendAnnounce} readOnly />
              <span>Append Announcement on Timeout</span>
            </div>

            <div className="modal-field check-row" onClick={() => setForm((p) => ({ ...p, timeoutIvrRet: !p.timeoutIvrRet }))}>
              <input type="checkbox" checked={form.timeoutIvrRet} readOnly />
              <span>Return on Timeout</span>
            </div>

            <div className="modal-field">
              <label>Timeout Recording</label>
              <select className="text-input" value={form.timeoutRecording} onChange={(e) => setForm((p) => ({ ...p, timeoutRecording: e.target.value }))}>
                <option value="0">None</option>
                {recordingOptions.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Timeout Destination</label>
              <select className="text-input" value={form.timeoutDestType} onChange={(e) => setForm((p) => ({ ...p, timeoutDestType: e.target.value as DestType, timeoutDestValue: '' }))}>
                <option value="">Select…</option>
                {DEST_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
              {form.timeoutDestType === 'custom' ? (
                <input type="text" className="text-input dest-value" placeholder="e.g. app-blackhole,hangup,1" value={form.timeoutDestValue} onChange={(e) => setForm((p) => ({ ...p, timeoutDestValue: e.target.value }))} />
              ) : destOptionsMap[form.timeoutDestType] ? (
                <select className="text-input dest-value" value={form.timeoutDestValue} onChange={(e) => setForm((p) => ({ ...p, timeoutDestValue: e.target.value }))}>
                  <option value="">{destOptionsMap[form.timeoutDestType].placeholder}</option>
                  {destOptionsMap[form.timeoutDestType].options.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : null}
            </div>

            <div className="entries-section">
              <h3>IVR Entries</h3>
              {form.entries.map((entry, idx) => (
                <div className="entry-card" key={idx}>
                  <div className="entry-top">
                    <input
                      type="text"
                      className="text-input entry-key"
                      placeholder="Key"
                      value={entry.selection}
                      onChange={(e) => handleEntryChange(idx, 'selection', e.target.value)}
                    />
                    <select
                      className="text-input"
                      value={entry.destType}
                      onChange={(e) => {
                        handleEntryChange(idx, 'destType', e.target.value as DestType)
                        handleEntryChange(idx, 'destValue', '')
                      }}
                    >
                      <option value="">Type…</option>
                      {DEST_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                    <label className="entry-return">
                      <input
                        type="checkbox"
                        checked={entry.ivrRet}
                        onChange={(e) => handleEntryChange(idx, 'ivrRet', e.target.checked)}
                      />
                      <span>Ret</span>
                    </label>
                    <button
                      type="button"
                      className="remove-entry"
                      onClick={() => handleRemoveEntry(idx)}
                      title="Remove entry"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  {entry.destType === 'custom' ? (
                    <input type="text" className="text-input entry-dest" placeholder="e.g. app-blackhole,hangup,1" value={entry.destValue} onChange={(e) => handleEntryChange(idx, 'destValue', e.target.value)} />
                  ) : destOptionsMap[entry.destType] ? (
                    <select className="text-input entry-dest" value={entry.destValue} onChange={(e) => handleEntryChange(idx, 'destValue', e.target.value)}>
                      <option value="">{destOptionsMap[entry.destType].placeholder}</option>
                      {destOptionsMap[entry.destType].options.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  ) : null}
                </div>
              ))}
              <button type="button" className="add-entry-btn" onClick={handleAddEntry}>
                <Plus size={12} style={{ marginRight: 4 }} />
                Add Entry
              </button>
            </div>

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>
                Cancel
              </button>
              <button
                className="primary-btn"
                onClick={handleSave}
                disabled={isSaving}
              >
                {isSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete IVR</h2>
            <p className="modal-body">
              Are you sure you want to delete IVR <strong>{deleteTarget.name}</strong>? This cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button
                className="delete-btn-confirm"
                onClick={handleDelete}
                disabled={deleteMutation.isPending}
              >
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
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 520px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-small { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { font-size: 14px; color: #37352f; line-height: 1.6; margin: 0 0 20px; }
        .modal-field { margin-bottom: 16px; }
        .modal-field label { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .text-input { width: 100%; border: 1px solid #e9e9e7; border-radius: 7px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .text-input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }
        .field-hint { display: block; font-size: 11px; color: #a5a5a0; margin-top: 4px; }
        .dest-value { margin-top: 8px; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
        .section-divider { display: flex; align-items: center; gap: 12px; margin: 20px 0 16px; color: #787774; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
        .section-divider::before, .section-divider::after { content: ''; flex: 1; height: 1px; background: #e9e9e7; }
        .check-row { display: flex; align-items: center; gap: 4px; cursor: pointer; font-size: 13px; }
        .check-row input[type="checkbox"] { width: 16px; height: 16px; pointer-events: none; }
        .entries-section { margin-bottom: 16px; }
        .entries-section h3 { font-size: 12px; font-weight: 600; color: #37352f; text-transform: uppercase; letter-spacing: 0.3px; margin-bottom: 8px; }
        .entry-card { border: 1px solid #e9e9e7; border-radius: 7px; padding: 10px 12px; margin-bottom: 8px; background: #fafaf9; }
        .entry-top { display: flex; gap: 8px; align-items: center; }
        .entry-top .text-input { flex: 1; width: auto; min-width: 0; }
        .entry-key { flex: 0 0 56px !important; }
        .entry-dest { margin-top: 8px; width: 100%; }
        .entry-return { display: flex; align-items: center; gap: 4px; font-size: 12px; color: #37352f; white-space: nowrap; flex-shrink: 0; cursor: pointer; }
        .entry-return input[type="checkbox"] { width: 14px; height: 14px; }
        .remove-entry { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #c0362c; cursor: pointer; flex-shrink: 0; }
        .remove-entry:hover { background: #fce8e6; }
        .add-entry-btn { padding: 6px 14px; border: 1px dashed #d7d5d1; background: #fff; border-radius: 7px; font-size: 12px; cursor: pointer; color: #787774; font-family: inherit; }
        .add-entry-btn:hover { background: #f7f6f3; border-color: #b0afab; }
      `}</style>
    </DashboardLayout>
  )
}
