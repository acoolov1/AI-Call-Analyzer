'use client'

import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useMohList,
  useCreateMoh,
  useUpdateMoh,
  useDeleteMoh,
  useUploadMohAudio,
  useDeleteMohAudio,
  type MohCategory,
} from '@/hooks/use-moh'
import { PenSquare, Trash, Upload, X } from 'lucide-react'

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function firstPlaybackFile(cat: MohCategory): string | null {
  if (!cat.files.length || cat.type !== 'files' || cat.random) return null
  return [...cat.files].sort((a, b) => a.localeCompare(b))[0] || null
}

interface MohForm {
  name: string
  type: string
  random: boolean
}

const emptyForm: MohForm = { name: '', type: 'files', random: false }

export default function MusicOnHoldPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'music_on_hold.edit')
  const canDelete = hasPermission(myPermissions, 'music_on_hold.delete')
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'music_on_hold.view')

  const { data: mohData, isLoading, error: listError } = useMohList()
  const createMutation = useCreateMoh()
  const updateMutation = useUpdateMoh()
  const deleteMutation = useDeleteMoh()
  const uploadMutation = useUploadMohAudio()
  const deleteAudioMutation = useDeleteMohAudio()

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<MohCategory | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<MohCategory | null>(null)
  const [form, setForm] = useState<MohForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [deletingFileName, setDeletingFileName] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [audioVersion, setAudioVersion] = useState(0)

  const [playingAudio, setPlayingAudio] = useState<string | null>(null)
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({})
  const loadedMetadataRef = useRef<Record<string, boolean>>({})
  const [audioTimes, setAudioTimes] = useState<Record<string, { current: number; duration: number }>>({})

  const categories = useMemo(() => {
    if (!mohData?.categories) return []
    return [...mohData.categories].sort((a, b) => a.category.localeCompare(b.category))
  }, [mohData])

  const audioUrlForFile = useCallback((categoryId: string, fileName: string) => {
    const qs = new URLSearchParams()
    qs.set('file', fileName)
    if (selectedUserId) qs.set('userId', selectedUserId)
    if (selectedAccountId) qs.set('accountId', selectedAccountId)
    qs.set('v', String(audioVersion))
    return `/api/music-on-hold-audio/${encodeURIComponent(categoryId)}?${qs.toString()}`
  }, [selectedUserId, selectedAccountId, audioVersion])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const stopAllAudio = useCallback(() => {
    Object.values(audioRefs.current).forEach((el) => {
      if (el && !el.paused) el.pause()
    })
    setPlayingAudio(null)
  }, [])

  const handleOpenCreate = useCallback(() => {
    setForm(emptyForm)
    setModalError(null)
    setPendingFile(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((cat: MohCategory) => {
    setForm({ name: cat.category, type: cat.type, random: cat.random })
    setModalError(null)
    setPendingFile(null)
    setEditTarget(cat)
  }, [])

  const handleCloseModal = useCallback(() => {
    stopAllAudio()
    setIsCreating(false)
    setEditTarget(null)
    setPendingFile(null)
    setModalError(null)
    setDeletingFileName(null)
  }, [stopAllAudio])

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const allowed = ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3']
    if (!allowed.includes(file.type)) {
      setModalError('Only WAV and MP3 files are supported.')
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setModalError('File must be under 20 MB.')
      return
    }
    setModalError(null)
    setPendingFile(file)
    if (e.target) e.target.value = ''
  }, [])

  const handleRemovePendingFile = useCallback(() => {
    setPendingFile(null)
  }, [])

  const toggleAudio = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    Object.entries(audioRefs.current).forEach(([id, element]) => {
      if (id !== audioId && element && !element.paused) element.pause()
    })
    if (audio.paused) {
      audio.play()
      setPlayingAudio(audioId)
    } else {
      audio.pause()
      setPlayingAudio(null)
    }
  }, [])

  const handleAudioEnded = useCallback((audioId: string) => {
    if (playingAudio === audioId) setPlayingAudio(null)
    setAudioTimes(prev => ({
      ...prev,
      [audioId]: { current: 0, duration: prev[audioId]?.duration || audioRefs.current[audioId]?.duration || 0 },
    }))
  }, [playingAudio])

  const handleTimeUpdate = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    setAudioTimes(prev => {
      const prevDuration = prev[audioId]?.duration || 0
      const nextDuration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : prevDuration
      return { ...prev, [audioId]: { current: audio.currentTime, duration: nextDuration } }
    })
  }, [])

  const handleLoadedMetadata = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    const duration = audio.duration
    if (!Number.isFinite(duration) || duration <= 0) return
    loadedMetadataRef.current[audioId] = true
    setAudioTimes(prev => {
      const prevEntry = prev[audioId]
      if (prevEntry && prevEntry.duration === duration) return prev
      return { ...prev, [audioId]: { current: prevEntry?.current || 0, duration } }
    })
  }, [])

  const handleDurationChange = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    const duration = audio.duration
    if (!Number.isFinite(duration) || duration <= 0) return
    setAudioTimes(prev => {
      const prevEntry = prev[audioId]
      if (prevEntry && prevEntry.duration === duration) return prev
      return { ...prev, [audioId]: { current: prevEntry?.current || 0, duration } }
    })
  }, [])

  const handleSeek = useCallback((audioId: string, value: number) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    audio.currentTime = value
    setAudioTimes(prev => ({
      ...prev,
      [audioId]: { ...prev[audioId], current: value, duration: prev[audioId]?.duration || audio.duration || 0 },
    }))
  }, [])

  const handleDeleteExistingAudio = useCallback(async (fileName: string) => {
    if (!editTarget) return
    setDeletingFileName(fileName)
    setModalError(null)
    try {
      await deleteAudioMutation.mutateAsync({ categoryId: editTarget.id, fileName })
      stopAllAudio()
      setAudioVersion(v => v + 1)
      setNotification({ type: 'success', message: `Removed "${fileName}" from "${editTarget.category}".` })
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to delete audio file.'))
    } finally {
      setDeletingFileName(null)
    }
  }, [editTarget, deleteAudioMutation, stopAllAudio, handleCloseModal])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (isCreating && !form.name.trim()) {
      setModalError('Category name is required.')
      return
    }
    if (form.type !== 'files' && pendingFile) {
      setModalError('Audio files can only be uploaded for file-based categories.')
      return
    }
    setIsSaving(true)
    try {
      if (isCreating) {
        const result = await createMutation.mutateAsync({
          name: form.name.trim(),
          type: form.type,
          file: pendingFile || undefined,
        })
        if (result?.uploadError) {
          setNotification({ type: 'error', message: `Category "${form.name.trim()}" created, but audio upload failed: ${result.uploadError}` })
        } else if (result?.uploadedFile) {
          setNotification({ type: 'success', message: `Category "${form.name.trim()}" created with audio file.` })
        } else {
          setNotification({ type: 'success', message: `Category "${form.name.trim()}" created.` })
        }
      } else if (editTarget) {
        await updateMutation.mutateAsync({ categoryId: editTarget.id, params: { type: form.type, random: form.random } })
        if (pendingFile) {
          try {
            await uploadMutation.mutateAsync({ categoryId: editTarget.id, file: pendingFile })
            setAudioVersion(v => v + 1)
          } catch (uploadErr: any) {
            setNotification({ type: 'error', message: `Category updated but file upload failed: ${apiErrorMessage(uploadErr)}` })
            handleCloseModal()
            setIsSaving(false)
            return
          }
        }
        setNotification({ type: 'success', message: `Category "${editTarget.category}" updated${pendingFile ? ' with new audio file' : ''}.` })
      }
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to save category.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, pendingFile, createMutation, updateMutation, uploadMutation, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Category "${deleteTarget.category}" deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete category.') })
    }
  }, [deleteTarget, deleteMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) router.replace('/home')
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  useEffect(() => {
    if (form.type !== 'files' && pendingFile) {
      setPendingFile(null)
    }
  }, [form.type, pendingFile])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const showModal = isCreating || editTarget !== null
  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load music on hold categories.') : null
  const canUploadInModal = form.type === 'files'

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Music on Hold</h1>
            <p className="page-subtitle">
              {categories.length} categor{categories.length !== 1 ? 'ies' : 'y'}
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

        {isLoading && !mohData ? (
          <div className="loading-state">Loading music on hold categories...</div>
        ) : categories.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No music on hold categories found.</p>
            <p className="empty-hint">Create your first category or check your FreePBX SSH credentials.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Directory</th>
                  <th>Playback</th>
                  <th>Files</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((cat) => (
                  <tr key={cat.id}>
                    <td>
                      <div className="category-cell">
                        <span className="ext-number">{cat.category}</span>
                        {cat.isDefault && <span className="default-badge">System Default</span>}
                      </div>
                      <div className="category-meta">
                        Type: {cat.type}{cat.random ? ' · Random enabled' : ''}
                      </div>
                    </td>
                    <td className="path-cell">{cat.directory || '—'}</td>
                    <td className="text-cell">
                      <div>{cat.playbackOrder || '—'}</div>
                      {!cat.random && firstPlaybackFile(cat) && (
                        <div className="category-meta">Starts with: {firstPlaybackFile(cat)}</div>
                      )}
                    </td>
                    <td>
                      {cat.files.length > 0 ? (
                        <div className="file-list">
                          {cat.files.map((fileName) => {
                            const audioId = `moh-${cat.id}-${fileName}`
                            return (
                              <div key={fileName} className="file-list-item">
                                <div className="file-name">{fileName}</div>
                                <div className="audio-player-container">
                                  <button
                                    type="button"
                                    className={`audio-play-btn ${playingAudio === audioId ? 'playing' : ''}`}
                                    onClick={() => toggleAudio(audioId)}
                                    aria-label={playingAudio === audioId ? 'Pause' : 'Play'}
                                  >
                                    {playingAudio === audioId ? (
                                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" /></svg>
                                    ) : (
                                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                                    )}
                                  </button>
                                  <div className="audio-controls">
                                    <div className="audio-time-display">
                                      <span className="time-current">{formatTime(audioTimes[audioId]?.current || 0)}</span>
                                      <span className="time-separator">/</span>
                                      <span className="time-duration">{audioTimes[audioId]?.duration && audioTimes[audioId]!.duration > 0 ? formatTime(audioTimes[audioId]!.duration) : '--:--'}</span>
                                    </div>
                                    <input
                                      type="range"
                                      className="audio-seek-bar"
                                      min="0"
                                      max={audioTimes[audioId]?.duration || 100}
                                      value={audioTimes[audioId]?.current || 0}
                                      onChange={(e) => handleSeek(audioId, parseFloat(e.target.value))}
                                      step="0.1"
                                      disabled={playingAudio !== audioId || !audioTimes[audioId]?.duration || audioTimes[audioId]!.duration <= 0}
                                    />
                                  </div>
                                  <audio
                                    ref={(el) => {
                                      if (el) {
                                        audioRefs.current[audioId] = el
                                        if (el.readyState >= 1 && !loadedMetadataRef.current[audioId]) handleLoadedMetadata(audioId)
                                      } else {
                                        delete audioRefs.current[audioId]
                                        delete loadedMetadataRef.current[audioId]
                                      }
                                    }}
                                    preload="none"
                                    onEnded={() => handleAudioEnded(audioId)}
                                    onTimeUpdate={() => handleTimeUpdate(audioId)}
                                    onLoadedMetadata={() => handleLoadedMetadata(audioId)}
                                    onDurationChange={() => handleDurationChange(audioId)}
                                  >
                                    <source src={audioUrlForFile(cat.id, fileName)} type={fileName.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav'} />
                                  </audio>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <span className="no-audio">No files</span>
                      )}
                    </td>
                    <td>
                      <div className="actions-cell">
                        {canEdit && <button className="icon-action" onClick={() => handleOpenEdit(cat)} title="Edit category">
                          <PenSquare size={13} />
                        </button>}
                        {canDelete && <button className="icon-action delete" onClick={() => setDeleteTarget(cat)} disabled={deleteMutation.isPending} title="Delete category">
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
              {isCreating ? 'New Category' : 'Edit Category'}
            </h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Category Name {isCreating ? '*' : ''}</label>
              <input type="text" className="text-input" placeholder="e.g. custom-hold" value={form.name} onChange={(e) => setForm(p => ({ ...p, name: e.target.value }))} disabled={!!editTarget} autoFocus={isCreating} />
              {editTarget && <span className="field-hint">Category name cannot be changed</span>}
            </div>

            {editTarget && (
              <div className="modal-field">
                <label>System Behavior</label>
                <div className="system-info-card">
                  <div><strong>Class:</strong> {editTarget.isDefault ? 'System default' : 'Custom category'}</div>
                  <div><strong>Directory:</strong> <span className="path-inline">{editTarget.directory || '—'}</span></div>
                  <div><strong>Playback:</strong> {editTarget.playbackOrder || '—'}</div>
                  {!editTarget.random && firstPlaybackFile(editTarget) && (
                    <div><strong>First file played:</strong> {firstPlaybackFile(editTarget)}</div>
                  )}
                </div>
              </div>
            )}

            <div className="modal-field">
              <label>Type</label>
              <select className="text-input" value={form.type} onChange={(e) => setForm(p => ({ ...p, type: e.target.value }))}>
                <option value="files">Files</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div className="checkbox-row">
              <input type="checkbox" id="random" checked={form.random} onChange={(e) => setForm(p => ({ ...p, random: e.target.checked }))} />
              <label htmlFor="random">Random playback order</label>
            </div>

            {editTarget && editTarget.files.length > 0 && (
              <div className="modal-field">
                <label>Current Audio Files</label>
                <div className="modal-file-list">
                  {editTarget.files.map((fileName) => {
                    const audioId = `edit-${editTarget.id}-${fileName}`
                    return (
                      <div key={fileName} className="modal-file-item">
                        <div className="modal-audio-file">{fileName}</div>
                        <div className="modal-player-row">
                          <div className="audio-player-container">
                            <button
                              type="button"
                              className={`audio-play-btn ${playingAudio === audioId ? 'playing' : ''}`}
                              onClick={() => toggleAudio(audioId)}
                              aria-label={playingAudio === audioId ? 'Pause' : 'Play'}
                            >
                              {playingAudio === audioId ? (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" /></svg>
                              ) : (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                              )}
                            </button>
                            <div className="audio-controls">
                              <div className="audio-time-display">
                                <span className="time-current">{formatTime(audioTimes[audioId]?.current || 0)}</span>
                                <span className="time-separator">/</span>
                                <span className="time-duration">{audioTimes[audioId]?.duration && audioTimes[audioId]!.duration > 0 ? formatTime(audioTimes[audioId]!.duration) : '--:--'}</span>
                              </div>
                              <input
                                type="range"
                                className="audio-seek-bar"
                                min="0"
                                max={audioTimes[audioId]?.duration || 100}
                                value={audioTimes[audioId]?.current || 0}
                                onChange={(e) => handleSeek(audioId, parseFloat(e.target.value))}
                                step="0.1"
                                disabled={playingAudio !== audioId || !audioTimes[audioId]?.duration || audioTimes[audioId]!.duration <= 0}
                              />
                            </div>
                            <audio
                              ref={(el) => {
                                if (el) {
                                  audioRefs.current[audioId] = el
                                  if (el.readyState >= 1 && !loadedMetadataRef.current[audioId]) handleLoadedMetadata(audioId)
                                } else {
                                  delete audioRefs.current[audioId]
                                  delete loadedMetadataRef.current[audioId]
                                }
                              }}
                              preload="none"
                              onEnded={() => handleAudioEnded(audioId)}
                              onTimeUpdate={() => handleTimeUpdate(audioId)}
                              onLoadedMetadata={() => handleLoadedMetadata(audioId)}
                              onDurationChange={() => handleDurationChange(audioId)}
                            >
                              <source src={audioUrlForFile(editTarget.id, fileName)} type={fileName.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav'} />
                            </audio>
                          </div>
                        </div>
                        <div className="file-action-row">
                          <button
                            type="button"
                            className="file-action-btn danger"
                            onClick={() => handleDeleteExistingAudio(fileName)}
                            disabled={deletingFileName === fileName}
                          >
                            <Trash size={12} />
                            {deletingFileName === fileName ? 'Removing...' : 'Remove File'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {canUploadInModal && !pendingFile && (
              <div className="modal-field">
                <label>Audio File</label>
                <div
                  className="upload-area"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={20} />
                  <span>{isCreating ? 'Click to upload a WAV or MP3 file' : 'Click to add a WAV or MP3 file'}</span>
                  <span className="upload-hint">{isCreating ? 'Optional on create · Max 20 MB' : 'Max 20 MB'}</span>
                </div>
              </div>
            )}

            {pendingFile && (
              <div className="modal-field">
                <label>{editTarget ? 'New Audio File' : 'Audio File'}</label>
                <div className="pending-file">
                  <div className="pending-file-info">
                    <span className="pending-file-name">{pendingFile.name}</span>
                    <span className="pending-file-size">{formatFileSize(pendingFile.size)}</span>
                  </div>
                  <button type="button" className="pending-file-remove" onClick={handleRemovePendingFile} title="Remove file">
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {!canUploadInModal && (
              <div className="field-hint" style={{ marginBottom: 12 }}>
                Custom categories do not store uploaded audio files in this app.
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".wav,.mp3,audio/wav,audio/x-wav,audio/mpeg"
              style={{ display: 'none' }}
              onChange={handleFileSelect}
            />

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>Cancel</button>
              <button className="primary-btn" onClick={handleSave} disabled={isSaving}>
                {isSaving ? (pendingFile ? 'Uploading...' : 'Saving...') : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Category</h2>
            <p className="modal-body">
              Are you sure you want to delete category <strong>{deleteTarget.category}</strong>? This will remove all associated audio files and cannot be undone.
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
        .ext-table td { padding: 10px 14px; border-bottom: 1px solid #f1f1ef; color: #37352f; vertical-align: top; }
        .ext-table tbody tr:last-child td { border-bottom: none; }
        .ext-table tbody tr:hover { background: #fafaf9; }
        .ext-number { font-weight: 600; font-variant-numeric: tabular-nums; }
        .text-cell { font-size: 12px; white-space: nowrap; max-width: 300px; overflow: hidden; text-overflow: ellipsis; }
        .category-cell { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .category-meta { margin-top: 4px; font-size: 11px; color: #787774; }
        .default-badge { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 600; color: var(--app-accent); background: var(--app-accent-soft-bg); border: 1px solid var(--app-accent-ring); text-transform: uppercase; letter-spacing: 0.3px; }
        .path-cell { max-width: 280px; font-size: 11px; color: #787774; font-family: 'SF Mono', 'Menlo', 'Consolas', monospace; word-break: break-all; }
        .actions-cell { display: flex; align-items: center; justify-content: center; gap: 1px; }
        .icon-action { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #5f5e59; cursor: pointer; transition: background 0.15s, color 0.15s; }
        .icon-action:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .icon-action.delete:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .icon-action:disabled { opacity: 0.35; cursor: not-allowed; }

        .file-list { display: flex; flex-direction: column; gap: 12px; min-width: 280px; }
        .file-list-item { display: flex; flex-direction: column; gap: 6px; }
        .file-name { font-family: 'SF Mono', 'Menlo', 'Consolas', monospace; font-size: 11px; color: #787774; word-break: break-all; }
        .no-audio { color: #9b9a97; font-size: 11px; font-style: italic; }

        .audio-player-container { display: flex; align-items: center; gap: 12px; width: 100%; }
        .audio-play-btn { width: 32px; height: 32px; border-radius: 50%; border: 1px solid var(--app-accent); background: var(--app-accent); display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s ease; padding: 0; outline: none; color: #ffffff; flex-shrink: 0; }
        .audio-play-btn:hover { background: var(--app-accent-hover); border-color: var(--app-accent-hover); }
        .audio-play-btn:active { transform: scale(0.95); }
        .audio-play-btn.playing { background: var(--app-accent-hover); border-color: var(--app-accent-hover); }
        .audio-play-btn svg { width: 14px; height: 14px; }
        .audio-controls { display: flex; flex-direction: column; gap: 6px; flex: 1; }
        .audio-time-display { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--app-accent); font-variant-numeric: tabular-nums; min-width: 85px; }
        .time-current { color: var(--app-accent); font-weight: 500; }
        .time-separator { color: var(--app-accent); }
        .time-duration { color: var(--app-accent); }
        .audio-seek-bar { -webkit-appearance: none; appearance: none; width: 100%; height: 4px; border-radius: 2px; background: #e9e9e7; outline: none; cursor: pointer; transition: background 0.15s ease; }
        .audio-seek-bar:hover { background: #d1d1cf; }
        .audio-seek-bar::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 12px; height: 12px; border-radius: 50%; background: var(--app-accent); cursor: pointer; transition: all 0.15s ease; }
        .audio-seek-bar::-webkit-slider-thumb:hover { background: var(--app-accent-hover); transform: scale(1.2); }
        .audio-seek-bar::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: var(--app-accent); border: none; cursor: pointer; transition: all 0.15s ease; }
        .audio-seek-bar::-moz-range-thumb:hover { background: var(--app-accent-hover); transform: scale(1.2); }

        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 560px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-small { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { font-size: 14px; color: #37352f; line-height: 1.6; margin: 0 0 20px; }
        .modal-field { margin-bottom: 16px; }
        .modal-field label { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .text-input { width: 100%; border: 1px solid #e9e9e7; border-radius: 7px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .text-input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }
        .field-hint { display: block; font-size: 11px; color: #a5a5a0; margin-top: 4px; }
        .system-info-card { display: grid; gap: 6px; padding: 10px 12px; border: 1px solid #e9e9e7; border-radius: 8px; background: #fafaf9; font-size: 12px; color: #37352f; }
        .path-inline { font-family: 'SF Mono', 'Menlo', 'Consolas', monospace; color: #787774; word-break: break-all; }

        .modal-file-list { display: flex; flex-direction: column; gap: 16px; }
        .modal-file-item { border: 1px solid #e9e9e7; border-radius: 8px; padding: 12px; background: #fafaf9; }
        .modal-audio-file { font-family: 'SF Mono', 'Menlo', 'Consolas', monospace; font-size: 12px; color: #787774; background: #f7f6f3; padding: 6px 10px; border-radius: 5px; margin-bottom: 4px; word-break: break-all; }
        .modal-player-row { margin-top: 8px; }
        .file-action-row { display: flex; gap: 8px; margin-top: 8px; }
        .file-action-btn { display: inline-flex; align-items: center; gap: 5px; padding: 5px 12px; border: 1px solid #d7d5d1; background: #fff; border-radius: 6px; font-size: 12px; cursor: pointer; color: #37352f; font-family: inherit; transition: all 0.15s; }
        .file-action-btn:hover:not(:disabled) { background: #f7f6f3; }
        .file-action-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .file-action-btn.danger { color: #c0362c; border-color: #f0b8b4; }
        .file-action-btn.danger:hover:not(:disabled) { background: #fce8e6; }

        .upload-area { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 24px 16px; border: 2px dashed #d7d5d1; border-radius: 8px; cursor: pointer; color: #787774; transition: all 0.15s ease; font-size: 13px; }
        .upload-area:hover { border-color: var(--app-accent); color: var(--app-accent); background: var(--app-accent-soft-bg); }
        .upload-hint { font-size: 11px; color: #a5a5a0; }

        .pending-file { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; background: #f0f9f4; border: 1px solid #a3d9b1; border-radius: 7px; }
        .pending-file-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .pending-file-name { font-size: 13px; color: #37352f; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .pending-file-size { font-size: 11px; color: #787774; }
        .pending-file-remove { display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none; background: none; cursor: pointer; color: #787774; border-radius: 4px; flex-shrink: 0; transition: all 0.15s; }
        .pending-file-remove:hover { background: #fce8e6; color: #c0362c; }

        .checkbox-row { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
        .checkbox-row input[type="checkbox"] { width: 16px; height: 16px; }
        .checkbox-row label { font-size: 13px; color: #37352f; text-transform: none; letter-spacing: 0; font-weight: 400; margin: 0; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </DashboardLayout>
  )
}
