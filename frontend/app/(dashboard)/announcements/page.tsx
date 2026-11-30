'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useExtensionsList } from '@/hooks/use-extensions'
import { useRingGroupsList } from '@/hooks/use-ring-groups'
import {
  useAnnouncementsList,
  useCreateAnnouncement,
  useUpdateAnnouncement,
  useDeleteAnnouncement,
  type Announcement,
} from '@/hooks/use-announcements'
import { useRecordingsList } from '@/hooks/use-recordings'
import { useIvrList } from '@/hooks/use-ivr'
import { PenSquare, Trash } from 'lucide-react'

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

interface AnnouncementForm {
  description: string
  recording_id: string
  allow_skip: boolean
  return_ivr: boolean
  destType: DestType
  destValue: string
}

const DEST_TYPES = [
  { value: 'extensions', label: 'Extensions' },
  { value: 'ring-groups', label: 'Ring Groups' },
  { value: 'announcements', label: 'Announcements' },
  { value: 'ivr', label: 'IVR' },
] as const
type DestType = typeof DEST_TYPES[number]['value'] | ''

const emptyForm: AnnouncementForm = {
  description: '',
  recording_id: '',
  allow_skip: false,
  return_ivr: false,
  destType: '',
  destValue: '',
}

function buildDestinationString(destType: DestType, destValue: string): string {
  if (destType === 'extensions' && destValue) return `from-did-direct,${destValue},1`
  if (destType === 'ring-groups' && destValue) return `ext-group,${destValue},1`
  if (destType === 'announcements' && destValue) return `app-announcement-${destValue},s,1`
  if (destType === 'ivr' && destValue) return `ivr-${destValue},s,1`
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
  return { destType: '', destValue: '' }
}

export default function AnnouncementsPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'announcements.edit')
  const canDelete = hasPermission(myPermissions, 'announcements.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'announcements.view')

  const { data: annData, isLoading, error: listError } = useAnnouncementsList()
  const { data: extData } = useExtensionsList()
  const { data: rgData } = useRingGroupsList()
  const { data: recData } = useRecordingsList()
  const { data: ivrData } = useIvrList()
  const createMutation = useCreateAnnouncement()
  const updateMutation = useUpdateAnnouncement()
  const deleteMutation = useDeleteAnnouncement()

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

  const recordingOptions = useMemo(() => {
    if (!recData?.recordings) return []
    return recData.recordings.map((r: any) => ({ value: String(r.id), label: r.displayname || r.name || `Recording ${r.id}` }))
  }, [recData])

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
  const [editTarget, setEditTarget] = useState<Announcement | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null)
  const [form, setForm] = useState<AnnouncementForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const announcements = useMemo(() => {
    if (!annData?.announcements) return []
    return [...annData.announcements].sort((a, b) => Number(a.announcementId) - Number(b.announcementId))
  }, [annData])

  const formatDestinationLabel = useCallback((postDest?: string) => {
    const parsed = parseDestinationConnection(postDest || '')
    if (!parsed.destType || !parsed.destValue) return postDest || '—'

    if (parsed.destType === 'extensions') {
      const match = extensionOptions.find(opt => opt.value === parsed.destValue)
      return match ? `Extension — ${match.label}` : `Extension — ${parsed.destValue}`
    }
    if (parsed.destType === 'ring-groups') {
      const match = ringGroupOptions.find(opt => opt.value === parsed.destValue)
      return match ? `Ring Group — ${match.label}` : `Ring Group — ${parsed.destValue}`
    }
    if (parsed.destType === 'announcements') {
      const match = announcementOptions.find(opt => opt.value === parsed.destValue)
      return match ? `Announcement — ${match.label}` : `Announcement — ${parsed.destValue}`
    }
    if (parsed.destType === 'ivr') {
      const match = ivrOptions.find(opt => opt.value === parsed.destValue)
      return match ? `IVR — ${match.label}` : `IVR — ${parsed.destValue}`
    }

    return postDest || '—'
  }, [announcementOptions, extensionOptions, ivrOptions, ringGroupOptions])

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

  const handleOpenEdit = useCallback((ann: Announcement) => {
    const parsedDest = parseDestinationConnection(ann.postDest || '')
    setForm({
      description: ann.description,
      recording_id: ann.recordingId ? String(ann.recordingId) : '',
      allow_skip: ann.allowSkip,
      return_ivr: ann.returnIvr,
      destType: parsedDest.destType,
      destValue: parsedDest.destValue,
    })
    setModalError(null)
    setEditTarget(ann)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    const post_dest = buildDestinationString(form.destType, form.destValue)
    if (!form.description.trim()) {
      setModalError('Description is required.')
      return
    }
    if (!post_dest) {
      setModalError('Please select a destination.')
      return
    }
    setIsSaving(true)
    try {
      const params = {
        description: form.description.trim(),
        recording_id: form.recording_id ? Number(form.recording_id) : undefined,
        allow_skip: form.allow_skip,
        return_ivr: form.return_ivr,
        post_dest,
      }
      if (isCreating) {
        await createMutation.mutateAsync(params)
        setNotification({ type: 'success', message: `Announcement "${form.description}" created.` })
      } else if (editTarget) {
        await updateMutation.mutateAsync({ announcementId: editTarget.announcementId, params })
        setNotification({ type: 'success', message: `Announcement "${form.description}" updated.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save announcement.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.announcementId)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Announcement "${deleteTarget.description}" deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete announcement.') })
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

  const showModal = isCreating || editTarget !== null
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load announcements.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Announcements</h1>
            <p className="page-subtitle">
              {annData ? `${annData.totalCount} announcement${annData.totalCount !== 1 ? 's' : ''}` : ''}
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

        {isLoading && !annData ? (
          <div className="loading-state">Loading announcements...</div>
        ) : announcements.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No announcements found.</p>
            <p className="empty-hint">Create your first announcement or check your FreePBX GraphQL credentials.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Description</th>
                  <th>Destination</th>
                  <th>Allow Skip</th>
                  <th>Return to IVR</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {announcements.map((ann) => (
                  <tr key={ann.id}>
                    <td className="ext-number">{ann.announcementId}</td>
                    <td className="text-cell">{ann.description || '\u2014'}</td>
                    <td className="text-cell">{formatDestinationLabel(ann.postDest)}</td>
                    <td className="text-cell">{ann.allowSkip ? 'Yes' : 'No'}</td>
                    <td className="text-cell">{ann.returnIvr ? 'Yes' : 'No'}</td>
                    <td>
                      <div className="actions-cell">
                        {canEdit && <button className="icon-action" onClick={() => handleOpenEdit(ann)} title="Edit">
                          <PenSquare size={13} />
                        </button>}
                        {canDelete && <button className="icon-action delete" onClick={() => setDeleteTarget(ann)} disabled={deleteMutation.isPending} title="Delete">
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
              {isCreating ? 'New Announcement' : 'Edit Announcement'}
            </h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Description *</label>
              <input type="text" className="text-input" placeholder="e.g. Welcome message" value={form.description} onChange={(e) => setForm(p => ({ ...p, description: e.target.value }))} autoFocus />
            </div>

            <div className="modal-field">
              <label>Recording</label>
              <select className="text-input" value={form.recording_id} onChange={(e) => setForm(p => ({ ...p, recording_id: e.target.value }))}>
                <option value="">None</option>
                {recordingOptions.map(r => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Destination *</label>
              <div className="dest-row">
                <select
                  className="text-input"
                  value={form.destType}
                  onChange={(e) => setForm(p => ({ ...p, destType: e.target.value as DestType, destValue: '' }))}
                >
                  <option value="">Select…</option>
                  {DEST_TYPES.map(t => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                {form.destType === 'extensions' && (
                  <select className="text-input" value={form.destValue} onChange={(e) => setForm(p => ({ ...p, destValue: e.target.value }))}>
                    <option value="">Select extension…</option>
                    {extensionOptions.map(ext => (
                      <option key={ext.value} value={ext.value}>{ext.label}</option>
                    ))}
                  </select>
                )}
                {form.destType === 'ring-groups' && (
                  <select className="text-input" value={form.destValue} onChange={(e) => setForm(p => ({ ...p, destValue: e.target.value }))}>
                    <option value="">Select ring group…</option>
                    {ringGroupOptions.map(rg => (
                      <option key={rg.value} value={rg.value}>{rg.label}</option>
                    ))}
                  </select>
                )}
                {form.destType === 'announcements' && (
                  <select className="text-input" value={form.destValue} onChange={(e) => setForm(p => ({ ...p, destValue: e.target.value }))}>
                    <option value="">Select announcement…</option>
                    {announcementOptions.map(a => (
                      <option key={a.value} value={a.value}>{a.label}</option>
                    ))}
                  </select>
                )}
                {form.destType === 'ivr' && (
                  <select className="text-input" value={form.destValue} onChange={(e) => setForm(p => ({ ...p, destValue: e.target.value }))}>
                    <option value="">Select IVR…</option>
                    {ivrOptions.map(ivr => (
                      <option key={ivr.value} value={ivr.value}>{ivr.label}</option>
                    ))}
                  </select>
                )}
              </div>
              <span className="field-hint">Select where the call goes after the announcement plays</span>
            </div>

            <div className="checkbox-row">
              <input type="checkbox" id="allow_skip" checked={form.allow_skip} onChange={(e) => setForm(p => ({ ...p, allow_skip: e.target.checked }))} />
              <label htmlFor="allow_skip">Allow skip</label>
            </div>

            <div className="checkbox-row">
              <input type="checkbox" id="return_ivr" checked={form.return_ivr} onChange={(e) => setForm(p => ({ ...p, return_ivr: e.target.checked }))} />
              <label htmlFor="return_ivr">Return to IVR</label>
            </div>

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
            <h2 className="modal-title">Delete Announcement</h2>
            <p className="modal-body">
              Are you sure you want to delete announcement <strong>{deleteTarget.description || deleteTarget.announcementId}</strong>? This cannot be undone.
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
        .dest-row { display: grid; grid-template-columns: minmax(160px, 1fr) minmax(0, 1fr); gap: 12px; }
        .field-hint { display: block; font-size: 11px; color: #a5a5a0; margin-top: 4px; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
        .checkbox-row { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
        .checkbox-row input[type="checkbox"] { width: 16px; height: 16px; }
        .checkbox-row label { font-size: 13px; color: #37352f; text-transform: none; letter-spacing: 0; font-weight: 400; margin: 0; }
        @media (max-width: 640px) {
          .dest-row { grid-template-columns: 1fr; }
        }
      `}</style>
    </DashboardLayout>
  )
}
