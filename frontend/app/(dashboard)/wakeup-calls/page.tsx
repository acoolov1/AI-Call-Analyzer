'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { getCurrentLocalDateInTimezone } from '@/lib/timezone'
import { WAKEUP_CALL_SETTINGS_PERMISSION } from '@/lib/permission-definitions'
import {
  useWakeupCallsList,
  useCreateWakeupCall,
  useDeleteWakeupCall,
  useUpdateWakeupSettings,
  type WakeupCall,
  type WakeupSettings,
} from '@/hooks/use-wakeup-calls'
import { useExtensionsList } from '@/hooks/use-extensions'
import { Trash, Plus, Settings2, ChevronDown, ChevronUp } from 'lucide-react'

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

interface WakeupForm {
  destination: string
  day: string
  time: string
  language: string
}

const emptyForm: WakeupForm = { destination: '', day: '', time: '07:00', language: 'en' }

function getTomorrowDate(timeZone: string): string {
  const todayLocal = getCurrentLocalDateInTimezone(timeZone || 'UTC')
  const [year, month, day] = String(todayLocal).split('-').map((value) => Number(value))
  const d = new Date(Date.UTC(year, (month || 1) - 1, day || 1))
  d.setDate(d.getDate() + 1)
  return d.toISOString().split('T')[0]
}

function formatWakeupDate(call: WakeupCall, timeZone: string): string {
  void timeZone
  if (!call?.date) return ''
  const [year, month, day] = String(call.date).split('-')
  if (!year || !month || !day) return call.date
  return `${month}/${day}/${year}`
}

function formatWakeupTime(call: WakeupCall, timeZone: string): string {
  void timeZone
  const value = String(call?.time || '').trim()
  const match = value.match(/^(\d{2}):(\d{2})(?::\d{2})?$/)
  if (!match) return value
  const hour24 = Number(match[1])
  const minute = match[2]
  const suffix = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 || 12
  return `${hour12}:${minute} ${suffix}`
}

export default function WakeupCallsPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const userTimeZone = currentUser?.timezone || 'UTC'
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'wakeup_calls.edit')
  const canDelete = hasPermission(myPermissions, 'wakeup_calls.delete')
  const canManageSettings = isSuperAdmin(currentUser) || hasPermission(myPermissions, WAKEUP_CALL_SETTINGS_PERMISSION)
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'wakeup_calls.view')

  const { data: wakeupData, isLoading, error: listError } = useWakeupCallsList()
  const createMutation = useCreateWakeupCall()
  const deleteMutation = useDeleteWakeupCall()
  const settingsMutation = useUpdateWakeupSettings()
  const { data: extData } = useExtensionsList()

  const extensionOptions = useMemo(() => {
    if (!extData?.extensions) return []
    return [...extData.extensions]
      .sort((a, b) => a.extensionId.localeCompare(b.extensionId, undefined, { numeric: true }))
      .map((e) => ({ value: e.extensionId, label: `${e.extensionId}${e.name ? ' — ' + e.name : ''}` }))
  }, [extData])

  const calls = useMemo(() => {
    return (wakeupData?.calls || []).slice().sort((a, b) => a.timestamp - b.timestamp)
  }, [wakeupData])

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<WakeupCall | null>(null)
  const [form, setForm] = useState<WakeupForm>({ ...emptyForm, day: getTomorrowDate(userTimeZone) })
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsForm, setSettingsForm] = useState<WakeupSettings | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [isSavingSettings, setIsSavingSettings] = useState(false)

  useEffect(() => {
    if (wakeupData?.settings && !settingsForm) {
      setSettingsForm({ ...wakeupData.settings })
    }
  }, [wakeupData?.settings, settingsForm])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleOpenCreate = useCallback(() => {
    setForm({ ...emptyForm, day: getTomorrowDate(userTimeZone) })
    setModalError(null)
    setIsCreating(true)
  }, [userTimeZone])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (!form.destination) {
      setModalError('Extension is required.')
      return
    }
    if (!form.day) {
      setModalError('Date is required.')
      return
    }
    if (!form.time) {
      setModalError('Time is required.')
      return
    }
    setIsSaving(true)
    try {
      await createMutation.mutateAsync({
        destination: form.destination,
        day: form.day,
        time: form.time,
        timeZone: userTimeZone,
        language: form.language || 'en',
      })
      setNotification({ type: 'success', message: `Wakeup call for ext ${form.destination} at ${form.time} on ${form.day} created.` })
      handleCloseModal()
    } catch (e: any) {
      setModalError(apiErrorMessage(e, 'Failed to create wakeup call.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, createMutation, handleCloseModal, userTimeZone])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync({ callId: deleteTarget.id, ext: deleteTarget.destination })
      setDeleteTarget(null)
      setNotification({ type: 'success', message: `Wakeup call for ext ${deleteTarget.destination} deleted.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, 'Failed to delete wakeup call.') })
    }
  }, [deleteTarget, deleteMutation])

  const handleSaveSettings = useCallback(async () => {
    if (!settingsForm) return
    setSettingsError(null)
    setIsSavingSettings(true)
    try {
      await settingsMutation.mutateAsync(settingsForm)
      setNotification({ type: 'success', message: 'Wakeup call settings updated.' })
    } catch (e: any) {
      setSettingsError(apiErrorMessage(e, 'Failed to save settings.'))
    } finally {
      setIsSavingSettings(false)
    }
  }, [settingsForm, settingsMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isAllowed && !isPermsLoading) router.replace('/home')
  }, [status, isUserLoading, isAllowed, isPermsLoading, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load wakeup calls.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Wakeup Calls</h1>
            <p className="page-subtitle">
              {wakeupData ? `${calls.length} scheduled call${calls.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            {canEdit && <button className="primary-btn" onClick={handleOpenCreate}>
              <Plus size={14} style={{ marginRight: 4 }} />
              New
            </button>}
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>{notification.message}</div>
        )}
        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {isLoading && !wakeupData ? (
          <div className="loading-state">Loading wakeup calls...</div>
        ) : calls.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No wakeup calls scheduled.</p>
            <p className="empty-hint">Create a wakeup call to ring an extension at a scheduled time.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Extension</th>
                  <th>Date</th>
                  <th>Time</th>
                  <th>Language</th>
                  <th style={{ textAlign: 'center', width: 80 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((call) => (
                  <tr key={call.filename || call.id}>
                    <td className="ext-number">{call.destination}</td>
                    <td className="text-cell">{formatWakeupDate(call, userTimeZone)}</td>
                    <td className="text-cell">{formatWakeupTime(call, userTimeZone)}</td>
                    <td className="text-cell">{call.language || '\u2014'}</td>
                    <td>
                      <div className="actions-cell">
                        {canDelete && <button
                          className="icon-action delete"
                          onClick={() => setDeleteTarget(call)}
                          disabled={deleteMutation.isPending}
                          title="Delete wakeup call"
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

        {/* Settings Panel */}
        {wakeupData?.settings && settingsForm && canManageSettings && (
          <div className="settings-panel">
            <button className="settings-toggle" onClick={() => setSettingsOpen(!settingsOpen)}>
              <Settings2 size={15} />
              <span>Wakeup Call Settings</span>
              {settingsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {settingsOpen && (
              <div className="settings-body">
                {settingsError && (
                  <div className="notification error" style={{ marginBottom: 12 }}>{settingsError}</div>
                )}

                <div className="settings-grid">
                  <div className="modal-field">
                    <label>Max Retries</label>
                    <input
                      type="number"
                      className="text-input"
                      value={settingsForm.maxretries}
                      onChange={(e) => setSettingsForm(p => p ? { ...p, maxretries: Number(e.target.value) } : p)}
                    />
                    <span className="field-hint">Times to retry if not answered</span>
                  </div>

                  <div className="modal-field">
                    <label>Wait Time (sec)</label>
                    <input
                      type="number"
                      className="text-input"
                      value={settingsForm.waittime}
                      onChange={(e) => setSettingsForm(p => p ? { ...p, waittime: Number(e.target.value) } : p)}
                    />
                    <span className="field-hint">Seconds to wait for answer</span>
                  </div>

                  <div className="modal-field">
                    <label>Retry Time (sec)</label>
                    <input
                      type="number"
                      className="text-input"
                      value={settingsForm.retrytime}
                      onChange={(e) => setSettingsForm(p => p ? { ...p, retrytime: Number(e.target.value) } : p)}
                    />
                    <span className="field-hint">Seconds between retries</span>
                  </div>

                  <div className="modal-field">
                    <label>Extension Length</label>
                    <input
                      type="number"
                      className="text-input"
                      value={settingsForm.extensionlength}
                      onChange={(e) => setSettingsForm(p => p ? { ...p, extensionlength: Number(e.target.value) } : p)}
                    />
                  </div>

                  <div className="modal-field">
                    <label>Caller Name</label>
                    <input
                      type="text"
                      className="text-input"
                      value={settingsForm.cnam}
                      onChange={(e) => setSettingsForm(p => p ? { ...p, cnam: e.target.value } : p)}
                    />
                  </div>

                  <div className="modal-field">
                    <label>Caller ID</label>
                    <input
                      type="text"
                      className="text-input"
                      value={settingsForm.cid}
                      onChange={(e) => setSettingsForm(p => p ? { ...p, cid: e.target.value } : p)}
                    />
                  </div>
                </div>

                <div className="modal-field check-row" onClick={() => setSettingsForm(p => p ? { ...p, operator_mode: !p.operator_mode } : p)}>
                  <input type="checkbox" checked={settingsForm.operator_mode} readOnly />
                  <span>Operator Mode</span>
                </div>

                <div className="settings-actions">
                  {canManageSettings && <button
                    className="primary-btn"
                    onClick={handleSaveSettings}
                    disabled={isSavingSettings}
                  >
                    {isSavingSettings ? 'Saving...' : 'Save Settings'}
                  </button>}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create Modal */}
      {isCreating && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">New Wakeup Call</h2>
            {modalError && <div className="notification error" style={{ marginBottom: 12 }}>{modalError}</div>}

            <div className="modal-field">
              <label>Extension *</label>
              {extensionOptions.length > 0 ? (
                <select
                  className="text-input"
                  value={form.destination}
                  onChange={(e) => setForm(p => ({ ...p, destination: e.target.value }))}
                  autoFocus
                >
                  <option value="">Select extension…</option>
                  {extensionOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className="text-input"
                  placeholder="e.g. 200"
                  value={form.destination}
                  onChange={(e) => setForm(p => ({ ...p, destination: e.target.value }))}
                  autoFocus
                />
              )}
            </div>

            <div className="modal-field">
              <label>Date *</label>
              <input
                type="date"
                className="text-input"
                value={form.day}
                onChange={(e) => setForm(p => ({ ...p, day: e.target.value }))}
              />
            </div>

            <div className="modal-field">
              <label>Time *</label>
              <input
                type="time"
                className="text-input"
                value={form.time}
                onChange={(e) => setForm(p => ({ ...p, time: e.target.value }))}
              />
            </div>

            <div className="modal-field">
              <label>Language</label>
              <select
                className="text-input"
                value={form.language}
                onChange={(e) => setForm(p => ({ ...p, language: e.target.value }))}
              >
                <option value="en">English</option>
                <option value="es">Spanish</option>
                <option value="fr">French</option>
                <option value="de">German</option>
                <option value="it">Italian</option>
                <option value="pt">Portuguese</option>
              </select>
            </div>

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>Cancel</button>
              <button className="primary-btn" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Creating...' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Wakeup Call</h2>
            <p className="modal-body">
              Are you sure you want to delete the wakeup call for extension <strong>{deleteTarget.destination}</strong> scheduled at <strong>{formatWakeupTime(deleteTarget, userTimeZone)}</strong> on <strong>{formatWakeupDate(deleteTarget, userTimeZone)}</strong>?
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
        .primary-btn { padding: 8px 18px; background: var(--app-accent); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; }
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
        .settings-panel { margin-top: 24px; background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: hidden; }
        .settings-toggle { display: flex; align-items: center; gap: 8px; width: 100%; padding: 14px 16px; background: none; border: none; cursor: pointer; font-size: 13px; font-weight: 600; color: #37352f; font-family: inherit; }
        .settings-toggle:hover { background: #fafaf9; }
        .settings-body { padding: 0 16px 16px; border-top: 1px solid #f1f1ef; }
        .settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 20px; margin-top: 16px; }
        .settings-actions { display: flex; justify-content: flex-end; margin-top: 16px; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 440px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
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
        .check-row { display: flex; align-items: center; gap: 4px; cursor: pointer; font-size: 13px; }
        .check-row input[type="checkbox"] { width: 16px; height: 16px; pointer-events: none; }
      `}</style>
    </DashboardLayout>
  )
}
