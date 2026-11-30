'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useRingGroupsList,
  useCreateRingGroup,
  useUpdateRingGroup,
  useDeleteRingGroup,
  type RingGroup,
} from '@/hooks/use-ring-groups'
import { PenSquare, Trash } from 'lucide-react'

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

const STRATEGIES = [
  { value: 'ringall', label: 'Ring All' },
  { value: 'hunt', label: 'Hunt' },
  { value: 'memoryhunt', label: 'Memory Hunt' },
  { value: 'firstavailable', label: 'First Available' },
  { value: 'firstnotonphone', label: 'First Not On Phone' },
]

// FreePBX ring-group call-recording modes (stored in ringgroups.recording).
// These are the only values the backend accepts and that the Asterisk dialplan honors.
const RECORDING_OPTIONS = [
  { value: 'dontcare', label: "Don't Care (follow extension/trunk)" },
  { value: 'force', label: 'Enabled (always record)' },
  { value: 'never', label: 'Disabled (never record)' },
]
const DEFAULT_RECORDING_MODE = 'dontcare'

// Short badge label + style variant for the ring-groups list recording column.
function recordingBadge(value: string | undefined): { label: string; variant: 'on' | 'off' | 'neutral' } {
  switch (String(value || DEFAULT_RECORDING_MODE).toLowerCase()) {
    case 'force':
      return { label: 'Enabled', variant: 'on' }
    case 'never':
      return { label: 'Disabled', variant: 'off' }
    default:
      return { label: "Don't Care", variant: 'neutral' }
  }
}

interface RingGroupForm {
  groupNumber: string
  description: string
  strategy: string
  extensionList: string
  ringTime: string
  callRecording: string
}
const emptyForm: RingGroupForm = { groupNumber: '', description: '', strategy: 'ringall', extensionList: '', ringTime: '20', callRecording: DEFAULT_RECORDING_MODE }

export default function RingGroupsPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'ring_groups.edit')
  const canDelete = hasPermission(myPermissions, 'ring_groups.delete')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'ring_groups.view')

  const { data: groupData, isLoading, error: listError } = useRingGroupsList()
  const createMutation = useCreateRingGroup()
  const updateMutation = useUpdateRingGroup()
  const deleteMutation = useDeleteRingGroup()

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<RingGroup | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RingGroup | null>(null)
  const [form, setForm] = useState<RingGroupForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const ringGroups = useMemo(() => {
    if (!groupData?.ringGroups) return []
    return [...groupData.ringGroups].sort((a, b) => Number(a.groupNumber) - Number(b.groupNumber))
  }, [groupData])

  // Webphone-enabled desk extensions for this account. Each is auto-paired with a hidden
  // WebRTC extension that WiseCall adds to the ring list so the browser phone also rings.
  const webphonePairs = useMemo(() => groupData?.webphonePairs ?? [], [groupData])

  // Which webphone-paired desk extensions are present in the list currently being edited.
  const activeWebphonePairs = useMemo(() => {
    if (!webphonePairs.length) return []
    const tokens = new Set(form.extensionList.split(/[-,]/).map(t => t.trim()).filter(Boolean))
    return webphonePairs.filter(p => tokens.has(p.deskExt))
  }, [webphonePairs, form.extensionList])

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

  const handleOpenEdit = useCallback((group: RingGroup) => {
    setForm({
      groupNumber: String(group.groupNumber),
      description: group.description || '',
      strategy: group.strategy || 'ringall',
      extensionList: group.extensionList || '',
      ringTime: String(group.ringTime ?? '20'),
      callRecording: group.callRecording || DEFAULT_RECORDING_MODE,
    })
    setModalError(null)
    setEditTarget(group)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (isCreating && !form.groupNumber.trim()) {
      setModalError('Group number is required.')
      return
    }
    if (!form.extensionList.trim()) {
      setModalError('Extension list is required.')
      return
    }
    setIsSaving(true)
    try {
      if (isCreating) {
        await createMutation.mutateAsync({
          groupNumber: Number(form.groupNumber),
          description: form.description.trim(),
          strategy: form.strategy,
          extensionList: form.extensionList.trim(),
          ringTime: Number(form.ringTime),
          callRecording: form.callRecording,
        })
        setNotification({ type: 'success', message: `Ring group ${form.groupNumber} created.` })
      } else if (editTarget) {
        await updateMutation.mutateAsync({
          groupNumber: editTarget.groupNumber,
          params: {
            description: form.description.trim(),
            strategy: form.strategy,
            extensionList: form.extensionList.trim(),
            ringTime: Number(form.ringTime),
            callRecording: form.callRecording,
          },
        })
        setNotification({ type: 'success', message: `Ring group ${editTarget.groupNumber} updated.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save ring group.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.groupNumber)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Ring group ${deleteTarget.groupNumber} deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete ring group.') })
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
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load ring groups.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Ring Groups</h1>
            <p className="page-subtitle">
              {groupData ? `${groupData.totalCount} group${groupData.totalCount !== 1 ? 's' : ''}` : ''}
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

        {isLoading && !groupData ? (
          <div className="loading-state">Loading ring groups...</div>
        ) : ringGroups.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No ring groups found.</p>
            <p className="empty-hint">Create your first ring group or check your FreePBX GraphQL credentials.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Group #</th>
                  <th>Description</th>
                  <th>Strategy</th>
                  <th>Extensions</th>
                  <th>Ring Time</th>
                  <th>Recording</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {ringGroups.map((group) => (
                  <tr key={group.id}>
                    <td className="ext-number">{group.groupNumber}</td>
                    <td className="text-cell">{group.description || '\u2014'}</td>
                    <td className="text-cell">{STRATEGIES.find(s => s.value === group.strategy)?.label || group.strategy || '\u2014'}</td>
                    <td className="text-cell">{group.extensionList || '\u2014'}</td>
                    <td className="text-cell">{group.ringTime != null ? `${group.ringTime}s` : '\u2014'}</td>
                    <td className="text-cell">
                      {(() => {
                        const b = recordingBadge(group.callRecording)
                        return <span className={`rec-badge ${b.variant}`}>{b.label}</span>
                      })()}
                    </td>
                    <td>
                      <div className="actions-cell">
                        {canEdit && <button className="icon-action" onClick={() => handleOpenEdit(group)} title="Edit ring group">
                          <PenSquare size={13} />
                        </button>}
                        {canDelete && <button className="icon-action delete" onClick={() => setDeleteTarget(group)} disabled={deleteMutation.isPending} title="Delete ring group">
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
              {isCreating ? 'New Ring Group' : 'Edit Ring Group'}
            </h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Group Number</label>
              <input type="text" className="text-input" placeholder="e.g. 600" value={form.groupNumber} onChange={(e) => setForm(p => ({ ...p, groupNumber: e.target.value }))} disabled={editTarget !== null} autoFocus />
            </div>

            <div className="modal-field">
              <label>Description</label>
              <input type="text" className="text-input" placeholder="e.g. Sales Team" value={form.description} onChange={(e) => setForm(p => ({ ...p, description: e.target.value }))} />
            </div>

            <div className="modal-field">
              <label>Strategy</label>
              <select className="text-input" value={form.strategy} onChange={(e) => setForm(p => ({ ...p, strategy: e.target.value }))}>
                {STRATEGIES.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>

            <div className="modal-field">
              <label>Extension List</label>
              <input type="text" className="text-input" placeholder="e.g. 200-201-202" value={form.extensionList} onChange={(e) => setForm(p => ({ ...p, extensionList: e.target.value }))} />
              <span className="field-hint">Dash-separated extension numbers, e.g. 200-201-202 (commas are also accepted).</span>
              {webphonePairs.length > 0 && (
                <div className="wp-hint">
                  <span className="wp-hint-title">Webphone-enabled extensions</span>
                  <span className="wp-hint-body">
                    {webphonePairs.map(p => p.deskExt).join(', ')} — their paired webphone{' '}
                    ({webphonePairs.map(p => p.webrtcExt).join(', ')}) is added to the ring list automatically so the browser phone also rings.
                  </span>
                  {activeWebphonePairs.length > 0 && (
                    <span className="wp-hint-active">
                      In this group: {activeWebphonePairs.map(p => `${p.deskExt} + ${p.webrtcExt}`).join(', ')}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="modal-field">
              <label>Ring Time</label>
              <input type="number" className="text-input" placeholder="20" value={form.ringTime} onChange={(e) => setForm(p => ({ ...p, ringTime: e.target.value }))} />
              <span className="field-hint">Seconds to ring before moving to next</span>
            </div>

            <div className="modal-field">
              <label>Call Recording</label>
              <select className="text-input" value={form.callRecording} onChange={(e) => setForm(p => ({ ...p, callRecording: e.target.value }))}>
                {RECORDING_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              <span className="field-hint">Enable or disable recording for calls through this ring group in FreePBX</span>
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
            <h2 className="modal-title">Delete Ring Group</h2>
            <p className="modal-body">
              Are you sure you want to delete ring group <strong>{deleteTarget.groupNumber}</strong>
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
        .rec-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 3px; font-size: 12px; font-weight: 400; letter-spacing: 0; white-space: nowrap; line-height: 1.4; border: none; }
        .rec-badge.on { background-color: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .rec-badge.off { background-color: rgba(55, 53, 47, 0.09); color: #37352f; }
        .rec-badge.neutral { background-color: transparent; color: #787774; padding-left: 0; }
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
        .wp-hint { display: flex; flex-direction: column; gap: 3px; margin-top: 8px; padding: 8px 10px; background: var(--app-accent-soft-bg); border: 1px solid var(--app-accent-ring); border-radius: 6px; }
        .wp-hint-title { font-size: 11px; font-weight: 600; color: var(--app-accent-hover); text-transform: uppercase; letter-spacing: 0.3px; }
        .wp-hint-body { font-size: 11px; color: #5f5e59; line-height: 1.5; }
        .wp-hint-active { font-size: 11px; font-weight: 500; color: var(--app-accent-hover); margin-top: 2px; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </DashboardLayout>
  )
}
