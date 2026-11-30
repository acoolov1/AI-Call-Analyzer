'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { useSelectedUser } from '@/hooks/use-selected-user'
import { useUser } from '@/hooks/use-user'
import { useAccountSettings, useSaveAccountSettings } from '@/hooks/use-account-settings'
import { useVoicemailRecipientUsers } from '@/hooks/use-voicemail'
import { isSuperAdmin } from '@/lib/permissions'
import { NO_VOICEMAIL_EXTENSION_MESSAGE } from '@/lib/scope-messages'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import type { FreePbxSettings } from '@/types/interaction'
import { useQueryClient } from '@tanstack/react-query'
import { Trash } from 'lucide-react'

type MailboxItem = {
  mailbox: string
  name?: string | null
  total?: number
  inboxCount?: number
  oldCount?: number
  lastReceivedAt?: string | null
}

type VmMessage = {
  id: string
  mailbox: string
  vmContext: string
  folder: string
  msgId: string
  receivedAt?: string | null
  callerId?: string
  durationSeconds?: number | null
  recordingPath?: string | null
  transcript?: string
  analysis?: string
  status: string
  error?: string | null
}

// Extension types that voicemail auto-delete can target. Mirrors the backend list in
// utils/voicemail-auto-delete.js. Order here drives the UI row order.
const VM_AUTO_DELETE_TYPES: { key: string; label: string }[] = [
  { key: 'user', label: 'User' },
  { key: 'department', label: 'Department' },
  { key: 'common_area', label: 'Common Area' },
  { key: 'room', label: 'Room' },
]
const DEFAULT_VM_AUTO_DELETE_DAYS = 30

type VmAutoDeleteTypesConfig = Record<string, { enabled: boolean; days: number }>

function buildDefaultAutoDeleteTypes(): VmAutoDeleteTypesConfig {
  const out: VmAutoDeleteTypesConfig = {}
  for (const { key } of VM_AUTO_DELETE_TYPES) {
    out[key] = { enabled: false, days: DEFAULT_VM_AUTO_DELETE_DAYS }
  }
  return out
}

/** Normalize a stored auto-delete types blob into a complete, well-typed config. */
function normalizeAutoDeleteTypes(raw: unknown): VmAutoDeleteTypesConfig {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, any>
  const out: VmAutoDeleteTypesConfig = {}
  for (const { key } of VM_AUTO_DELETE_TYPES) {
    const entry = src[key] && typeof src[key] === 'object' ? src[key] : {}
    const daysNum = Number.parseInt(String(entry.days), 10)
    out[key] = {
      enabled: Boolean(entry.enabled),
      days: Number.isFinite(daysNum) && daysNum >= 1 ? daysNum : DEFAULT_VM_AUTO_DELETE_DAYS,
    }
  }
  return out
}

const defaultVoicemailSettings: Pick<
  FreePbxSettings,
  | 'voicemail_enabled'
  | 'voicemail_base_path'
  | 'voicemail_context'
  | 'voicemail_folders'
  | 'voicemail_sync_interval_minutes'
  | 'voicemail_transcription_enabled'
  | 'voicemail_email_enabled'
  | 'voicemail_email_extra_user_id'
  | 'voicemail_auto_delete_enabled'
  | 'voicemail_auto_delete_run_time'
  | 'voicemail_auto_delete_types'
> = {
  voicemail_enabled: false,
  voicemail_base_path: '/var/spool/asterisk/voicemail',
  voicemail_context: 'default',
  voicemail_folders: ['INBOX', 'Old'],
  voicemail_sync_interval_minutes: 5,
  // Default true preserves today's behavior; only a super admin can turn it off.
  voicemail_transcription_enabled: true,
  voicemail_email_enabled: false,
  voicemail_email_extra_user_id: null,
  // Per-extension-type auto-delete. Absent = OFF; only a super admin configures it.
  voicemail_auto_delete_enabled: false,
  voicemail_auto_delete_run_time: '03:00',
  voicemail_auto_delete_types: buildDefaultAutoDeleteTypes(),
}

/** Format bold caller line for list: internal = "200 Eduard Akulov", external = full number and caller id */
function formatListCaller(m: VmMessage): string {
  const caller = (m.callerId || '').trim()
  const mailbox = String(m.mailbox || '').trim()
  if (!caller) return mailbox || 'Unknown'
  const match = caller.match(/^"([^"]*)"\s*<([^>]+)>$/) || caller.match(/^<([^>]+)>\s*"([^"]*)"$/)
  if (match) {
    const name = (match[1] || match[2] || '').trim()
    const number = (match[2] || match[1] || '').trim()
    if (number === mailbox || /^\d{3,5}$/.test(number)) return `${mailbox} ${name}`.trim() || caller
  }
  return caller
}

const fmtLocal = (iso: string | null | undefined, tz: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz || 'UTC',
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d)
  } catch {
    return d.toLocaleString()
  }
}

export default function VoicemailPage() {
  const { status } = useSession()
  const { selectedAccountId } = useAdminUser()
  const { data: currentUser } = useUser()
  const { data: user, isLoading: isUserLoading } = useSelectedUser()
  const queryClient = useQueryClient()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'voicemail.edit')
  const canDelete = hasPermission(myPermissions, 'voicemail.delete')
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const { data: accountSettings, isLoading: isLoadingAccountSettings } = useAccountSettings(effectiveAccountId)
  const saveAccountSettingsMutation = useSaveAccountSettings(effectiveAccountId)
  const { data: recipientUsers = [] } = useVoicemailRecipientUsers(effectiveAccountId, {
    enabled: Boolean(effectiveAccountId) && canEdit,
  })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'voicemail.view')
  const voicemailScope = useMemo(
    () => ({ accountId: effectiveAccountId || null }),
    [effectiveAccountId]
  )

  const tz = String((user as any)?.timezone || 'UTC')

  const [mailboxes, setMailboxes] = useState<MailboxItem[]>([])
  const [selectedMailbox, setSelectedMailbox] = useState<string>('')
  const [messages, setMessages] = useState<VmMessage[]>([])
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null)
  const [isSyncing, setIsSyncing] = useState(false)
  const [isLoadingMessages, setIsLoadingMessages] = useState(false)
  const [error, setError] = useState<string>('')
  // Authoritative voicemail-enabled flag, sourced from the same (voicemail.view-gated)
  // mailboxes endpoint as the mailbox list. null = not yet determined (still loading).
  const [voicemailEnabled, setVoicemailEnabled] = useState<boolean | null>(null)
  // false = regular user with no voicemail-enabled extension assigned (nothing to sync,
  // nothing to show). Default true so we never flash the "no extension" message while
  // the initial load is still in flight.
  const [canSync, setCanSync] = useState<boolean>(true)

  const [settingsForm, setSettingsForm] = useState({ ...defaultVoicemailSettings })
  const [isSaving, setIsSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string>('')
  const [saveMessageType, setSaveMessageType] = useState<'success' | 'error' | 'info'>('info')
  const [isClearingError, setIsClearingError] = useState(false)
  const [isDeletingMessage, setIsDeletingMessage] = useState(false)
  // Mailbox number currently being cleared via the mailbox-card trashcan (null = none).
  const [deletingMailbox, setDeletingMailbox] = useState<string | null>(null)
  // True while a manual "Delete now" voicemail auto-delete run is in flight.
  const [isRunningAutoDelete, setIsRunningAutoDelete] = useState(false)

  const [playingAudio, setPlayingAudio] = useState<string | null>(null)
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({})
  const loadedMetadataRef = useRef<Record<string, boolean>>({})
  const [audioTimes, setAudioTimes] = useState<Record<string, { current: number; duration: number }>>({})
  const [audioLoadError, setAudioLoadError] = useState<string | null>(null)

  const toggleAudio = async (audioId: string) => {
    const audio = audioRefs.current[audioId]
    Object.entries(audioRefs.current).forEach(([id, el]) => {
      if (id !== audioId && el && !el.paused) {
        el.pause()
        el.currentTime = 0
      }
    })
    if (audio?.paused) {
      // Mark as listened before playing so the backend has Old path when we request audio (avoids race)
      const msg = messages.find((m) => m.id === audioId)
      const patchUrl = buildApiUrl(`/api/v1/integrations/freepbx/voicemail/messages/${audioId}`, voicemailScope)
      const mailboxesUrl = buildApiUrl('/api/v1/integrations/freepbx/voicemail/mailboxes-db', voicemailScope)
      setAudioLoadError(null)
      // Optimistically move to Old so the purple "new" dot disappears instantly
      if (msg?.folder === 'INBOX') {
        setMessages((prev) => prev.map((m) => (m.id === audioId ? { ...m, folder: 'Old' as const } : m)))
      }
      try {
        await apiClient.patch(patchUrl, { listened: true })
        if (msg?.mailbox) {
          setMailboxes((prev) =>
            prev.map((mb) =>
              mb.mailbox === msg.mailbox
                ? {
                    ...mb,
                    inboxCount: Math.max(0, (mb.inboxCount ?? 0) - 1),
                    oldCount: (mb.oldCount ?? 0) + 1,
                  }
                : mb
            )
          )
        }
        const { data } = await apiClient.get(mailboxesUrl)
        setMailboxes((data?.data?.mailboxes || []) as MailboxItem[])
      } catch {
        if (msg?.folder === 'INBOX') {
          setMessages((prev) => prev.map((m) => (m.id === audioId ? { ...m, folder: 'INBOX' as const } : m)))
        }
        apiClient.get(mailboxesUrl).then(({ data }) => setMailboxes((data?.data?.mailboxes || []) as MailboxItem[])).catch(() => {})
      }
      if (audio) {
        audio.play()
        setPlayingAudio(audioId)
      }
    } else if (audio) {
      audio.pause()
      setPlayingAudio(null)
    }
  }

  const handleAudioEnded = (audioId: string) => {
    if (playingAudio === audioId) setPlayingAudio(null)
    setAudioTimes((prev) => ({
      ...prev,
      [audioId]: { current: 0, duration: prev[audioId]?.duration || audioRefs.current[audioId]?.duration || 0 },
    }))
  }

  const handleTimeUpdate = (audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    setAudioTimes((prev) => ({
      ...prev,
      [audioId]: {
        current: audio.currentTime,
        duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (prev[audioId]?.duration || 0),
      },
    }))
  }

  const handleLoadedMetadata = (audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    loadedMetadataRef.current[audioId] = true
    setAudioTimes((prev) => {
      const d = audio.duration
      if (prev[audioId]?.duration === d) return prev
      return { ...prev, [audioId]: { current: prev[audioId]?.current || 0, duration: d } }
    })
  }

  const handleSeek = (audioId: string, value: number) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    audio.currentTime = value
    setAudioTimes((prev) => ({
      ...prev,
      [audioId]: { ...prev[audioId], current: value, duration: prev[audioId]?.duration || audio.duration || 0 },
    }))
  }

  const handleDurationChange = (audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    setAudioTimes((prev) => {
      const d = audio.duration
      if (prev[audioId]?.duration === d) return prev
      return { ...prev, [audioId]: { current: prev[audioId]?.current || 0, duration: d } }
    })
  }

  useEffect(() => {
    setPlayingAudio(null)
    setAudioLoadError(null)
  }, [messages[0]?.id])

  useEffect(() => {
    if (accountSettings?.freepbxSettings) {
      setSettingsForm({
        voicemail_enabled: accountSettings.freepbxSettings.voicemail_enabled ?? false,
        voicemail_base_path: accountSettings.freepbxSettings.voicemail_base_path || '/var/spool/asterisk/voicemail',
        voicemail_context: accountSettings.freepbxSettings.voicemail_context || 'default',
        voicemail_folders: accountSettings.freepbxSettings.voicemail_folders || ['INBOX', 'Old'],
        voicemail_sync_interval_minutes: accountSettings.freepbxSettings.voicemail_sync_interval_minutes ?? 5,
        // Default true if backend hasn't set the key yet (older accounts).
        voicemail_transcription_enabled:
          accountSettings.freepbxSettings.voicemail_transcription_enabled !== false,
        voicemail_email_enabled: accountSettings.freepbxSettings.voicemail_email_enabled ?? false,
        voicemail_email_extra_user_id: accountSettings.freepbxSettings.voicemail_email_extra_user_id ?? null,
        voicemail_auto_delete_enabled: accountSettings.freepbxSettings.voicemail_auto_delete_enabled ?? false,
        voicemail_auto_delete_run_time: accountSettings.freepbxSettings.voicemail_auto_delete_run_time || '03:00',
        voicemail_auto_delete_types: normalizeAutoDeleteTypes(accountSettings.freepbxSettings.voicemail_auto_delete_types),
      })
    }
  }, [accountSettings?.freepbxSettings])

  const selectedMailboxRef = useRef(selectedMailbox)
  selectedMailboxRef.current = selectedMailbox

  const fetchMailboxes = useCallback(async () => {
    const url = buildApiUrl('/api/v1/integrations/freepbx/voicemail/mailboxes-db', voicemailScope)
    const { data } = await apiClient.get(url)
    const enabled = Boolean(data?.data?.voicemailEnabled)
    // `canSync` tells us whether this viewer should trigger a sync. Account-wide roles
    // always can; a regular user only when they have a voicemail-enabled extension
    // attached. Default to true when the backend doesn't send the field (older API).
    const canSync = data?.data?.canSync !== false
    setVoicemailEnabled(enabled)
    setCanSync(canSync)
    setMailboxes((data?.data?.mailboxes || []) as MailboxItem[])
    return { enabled, canSync }
  }, [voicemailScope])

  const fetchMessages = useCallback(async (mailbox: string) => {
    const url = buildApiUrl(
      `/api/v1/integrations/freepbx/voicemail/messages-db?mailbox=${encodeURIComponent(mailbox)}&limit=200&offset=0`,
      voicemailScope
    )
    const { data } = await apiClient.get(url)
    const raw = (data?.data?.messages || []) as VmMessage[]
    const sorted = [...raw].sort((a, b) => {
      const aNew = a.folder === 'INBOX' ? 1 : 0
      const bNew = b.folder === 'INBOX' ? 1 : 0
      if (bNew !== aNew) return bNew - aNew
      const at = a.receivedAt ? new Date(a.receivedAt).getTime() : 0
      const bt = b.receivedAt ? new Date(b.receivedAt).getTime() : 0
      return bt - at
    })
    setMessages(sorted)
    setSelectedMessageId((prev) => {
      const ids = new Set(sorted.map((m) => m.id))
      if (prev && ids.has(prev)) return prev
      return sorted[0]?.id ?? null
    })
  }, [voicemailScope])

  useEffect(() => {
    if (!isAllowed) return
    let cancelled = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    const POLL_MS = 1000

    async function init() {
      setError('')

      // Load DB mailboxes first. This same response tells us authoritatively whether
      // voicemail is enabled for the resolved account (same scope + permission as the data),
      // so we never have to infer it from a separate settings call that may lag or be empty.
      let enabled = false
      let canSync = false
      try {
        const res = await fetchMailboxes()
        enabled = res.enabled
        canSync = res.canSync
      } catch (e: any) {
        if (cancelled) return
        setError(e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to load voicemail')
      }

      // Skip the background sync and polling entirely when there is nothing to sync, so the
      // page doesn't flash a misleading "Syncing voicemails..." state or fire a pointless
      // sync request. This is the case when voicemail is disabled for the account, OR when a
      // regular user has no voicemail-enabled extension attached yet (canSync=false) — they
      // should just see the current (empty) view without triggering any PBX crawl.
      if (!enabled || !canSync) {
        if (!cancelled) setIsSyncing(false)
        return
      }

      if (!cancelled) setIsSyncing(true)

      // Fire background sync (ignore errors — backend guards against duplicates)
      const syncUrl = buildApiUrl('/api/v1/integrations/freepbx/voicemail/sync', voicemailScope)
      apiClient.post(syncUrl).catch(() => {})

      // Poll until sync finishes, then refresh data
      function poll() {
        if (cancelled) return
        pollTimer = setTimeout(async () => {
          if (cancelled) return
          try {
            const userUrl = buildApiUrl('/api/v1/user', voicemailScope)
            const { data } = await apiClient.get(userUrl)
            const inProgress = data?.data?.freepbxSettings?.voicemail_sync_in_progress
            if (cancelled) return
            if (!inProgress) {
              setIsSyncing(false)
              await fetchMailboxes()
              const mb = selectedMailboxRef.current
              if (mb) await fetchMessages(mb)
              return
            }
          } catch {}
          if (!cancelled) poll()
        }, POLL_MS)
      }
      poll()
    }

    init()
    return () => {
      cancelled = true
      if (pollTimer) clearTimeout(pollTimer)
    }
  }, [isAllowed, voicemailScope, fetchMailboxes, fetchMessages])

  useEffect(() => {
    if (!selectedMailbox) return
    let cancelled = false
    async function load() {
      setIsLoadingMessages(true)
      setError('')
      try {
        await fetchMessages(selectedMailbox)
      } catch (e: any) {
        if (cancelled) return
        const msg = e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to load voicemail messages'
        setError(String(msg))
      } finally {
        if (!cancelled) setIsLoadingMessages(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [selectedMailbox, fetchMessages])

  const selectedMsg = useMemo(() => {
    if (selectedMessageId) {
      const found = messages.find((m) => m.id === selectedMessageId)
      if (found) return found
    }
    return messages[0] || null
  }, [messages, selectedMessageId])

  useEffect(() => {
    const msg = selectedMsg
    if (msg?.id && msg.durationSeconds != null && Number.isFinite(msg.durationSeconds) && msg.durationSeconds > 0) {
      setAudioTimes((prev) => {
        if (prev[msg.id]?.duration && prev[msg.id]!.duration > 0) return prev
        return { ...prev, [msg.id]: { current: prev[msg.id]?.current || 0, duration: msg.durationSeconds! } }
      })
    }
  }, [selectedMsg?.id, selectedMsg?.durationSeconds])

  if (status === 'loading' || isUserLoading || isLoadingAccountSettings) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  if (status === 'unauthenticated') {
    redirect('/login')
  }

  if (isPermsLoading) return null

  if (!isAllowed && !isPermsLoading) {
    redirect('/home')
  }

  const handleSaveSettings = async () => {
    setIsSaving(true)
    setSaveMessage('')
    try {
      await saveAccountSettingsMutation.mutateAsync({
        freepbxSettings: {
          voicemail_enabled: Boolean(settingsForm.voicemail_enabled),
          voicemail_base_path: String(settingsForm.voicemail_base_path || '/var/spool/asterisk/voicemail'),
          voicemail_context: String(settingsForm.voicemail_context || 'default'),
          voicemail_folders: Array.isArray(settingsForm.voicemail_folders) ? settingsForm.voicemail_folders : ['INBOX', 'Old'],
          voicemail_sync_interval_minutes: Number(settingsForm.voicemail_sync_interval_minutes) || 5,
          voicemail_transcription_enabled: Boolean(settingsForm.voicemail_transcription_enabled),
          voicemail_email_enabled: Boolean(settingsForm.voicemail_email_enabled),
          voicemail_email_extra_user_id: settingsForm.voicemail_email_extra_user_id || null,
          voicemail_auto_delete_enabled: Boolean(settingsForm.voicemail_auto_delete_enabled),
          voicemail_auto_delete_run_time: String(settingsForm.voicemail_auto_delete_run_time || '03:00'),
          voicemail_auto_delete_types: normalizeAutoDeleteTypes(settingsForm.voicemail_auto_delete_types),
        },
      })
      setSaveMessage('Voicemail settings saved.')
      setSaveMessageType('success')
      queryClient.invalidateQueries({ queryKey: ['user'] })
      // Refresh the mailbox panel so its enabled/disabled state reflects the new setting.
      fetchMailboxes().catch(() => {})
    } catch (e: any) {
      const msg = e?.response?.data?.message || e?.response?.data?.error || e?.message || 'Failed to save settings'
      setSaveMessage(String(msg))
      setSaveMessageType('error')
    } finally {
      setIsSaving(false)
      setTimeout(() => setSaveMessage(''), 4000)
    }
  }

  const handleClearLastError = async () => {
    setIsClearingError(true)
    try {
      const url = buildApiUrl('/api/v1/integrations/freepbx/voicemail/clear-last-error', voicemailScope)
      await apiClient.post(url)
      queryClient.invalidateQueries({ queryKey: ['user'] })
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to clear'
      setSaveMessage(String(msg))
      setSaveMessageType('error')
      setTimeout(() => setSaveMessage(''), 4000)
    } finally {
      setIsClearingError(false)
    }
  }

  const handleRunAutoDeleteNow = async () => {
    if (isRunningAutoDelete) return
    if (!window.confirm('Run voicemail auto-delete now for this account? Voicemails older than each enabled type\u2019s retention period will be permanently deleted from the PBX.')) return
    setIsRunningAutoDelete(true)
    setSaveMessage('')
    try {
      const url = buildApiUrl('/api/v1/integrations/freepbx/voicemail/auto-delete/run-now', voicemailScope)
      const { data } = await apiClient.post(url)
      const deleted = data?.data?.deletedMessages ?? 0
      setSaveMessage(`Auto-delete complete \u2014 ${deleted} voicemail${deleted === 1 ? '' : 's'} removed.`)
      setSaveMessageType('success')
      setTimeout(() => setSaveMessage(''), 5000)
      queryClient.invalidateQueries({ queryKey: ['account-settings'] })
      await fetchMailboxes()
      if (selectedMailbox) await fetchMessages(selectedMailbox)
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to run auto-delete'
      setSaveMessage(String(msg))
      setSaveMessageType('error')
      setTimeout(() => setSaveMessage(''), 5000)
    } finally {
      setIsRunningAutoDelete(false)
    }
  }

  const handleDeleteVoicemail = async () => {
    const msg = selectedMsg
    if (!msg || !canDelete || isDeletingMessage) return
    if (!window.confirm('Delete this voicemail? It will also be removed from the PBX.')) return

    // Stop any in-flight playback for the deleted message
    const audioEl = audioRefs.current[msg.id]
    if (audioEl) {
      try {
        audioEl.pause()
        audioEl.currentTime = 0
      } catch {}
    }

    setIsDeletingMessage(true)
    setError('')
    try {
      const url = buildApiUrl(
        `/api/v1/integrations/freepbx/voicemail/messages/${msg.id}`,
        voicemailScope
      )
      await apiClient.delete(url)

      const nextId = messages.find((m) => m.id !== msg.id)?.id ?? null
      setSelectedMessageId(nextId)

      await Promise.all([
        fetchMailboxes(),
        selectedMailbox ? fetchMessages(selectedMailbox) : Promise.resolve(),
      ])
    } catch (e: any) {
      const m = e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to delete voicemail'
      setError(String(m))
    } finally {
      setIsDeletingMessage(false)
    }
  }

  // Delete EVERY voicemail in a mailbox (the trashcan on the mailbox card). Permanently
  // removes them from the PBX and the DB. Scoped/authorized server-side.
  const handleDeleteMailbox = async (mailbox: string) => {
    if (!canDelete || deletingMailbox) return
    if (!window.confirm(`Delete ALL voicemails for mailbox ${mailbox}? They will be permanently removed from the PBX. This cannot be undone.`)) return

    // Stop any in-flight playback before we tear down messages.
    Object.values(audioRefs.current).forEach((el) => {
      try { el?.pause() } catch {}
    })
    setPlayingAudio(null)

    setDeletingMailbox(mailbox)
    setError('')
    try {
      const url = buildApiUrl(
        `/api/v1/integrations/freepbx/voicemail/mailboxes/${encodeURIComponent(mailbox)}`,
        voicemailScope
      )
      await apiClient.delete(url)

      if (selectedMailbox === mailbox) {
        setSelectedMailbox('')
        setMessages([])
        setSelectedMessageId(null)
      }
      await fetchMailboxes()
    } catch (e: any) {
      const m = e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to delete mailbox voicemails'
      setError(String(m))
    } finally {
      setDeletingMailbox(null)
    }
  }

  const lastSync = fmtLocal((accountSettings as any)?.freepbxSettings?.voicemail_last_sync_at, tz)
  const nextSync = fmtLocal((accountSettings as any)?.freepbxSettings?.voicemail_next_sync_at, tz)
  const lastResult = (accountSettings as any)?.freepbxSettings?.voicemail_last_result
  const autoDeleteLastRun = fmtLocal((accountSettings as any)?.freepbxSettings?.voicemail_auto_delete_last_run_at, tz)
  const autoDeleteNextRun = fmtLocal((accountSettings as any)?.freepbxSettings?.voicemail_auto_delete_next_run_at, tz)
  const autoDeleteLastResult = (accountSettings as any)?.freepbxSettings?.voicemail_auto_delete_last_result
  // "Delete now" runs the PERSISTED config on the server, so gate it on the saved flag.
  const savedAutoDeleteEnabled = Boolean((accountSettings as any)?.freepbxSettings?.voicemail_auto_delete_enabled)

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Voicemail</h1>
            <p className="page-subtitle">
              {isSyncing
                ? 'Syncing voicemails...'
                : voicemailEnabled === false
                  ? 'Voicemail not enabled'
                  : canSync === false
                    ? 'No voicemail extension assigned'
                    : `${mailboxes.length} mailbox${mailboxes.length !== 1 ? 'es' : ''}`}
            </p>
          </div>
        </div>

        {error && <div className="setting-hint error">{error}</div>}

        <div className="settings-section">
          <div className="settings-card">
            <div className="setting-item" style={{ paddingTop: 0 }}>
              <div className="setting-label">Mailboxes</div>
              <div className="mailbox-grid">
                {voicemailEnabled === false ? (
                  <div className="setting-hint">
                    Voicemail is not enabled for this account.
                    {canEdit ? ' Enable it in the Voicemail settings below to start syncing mailboxes.' : ''}
                  </div>
                ) : canSync === false ? (
                  <div className="setting-hint">{NO_VOICEMAIL_EXTENSION_MESSAGE}</div>
                ) : mailboxes.length === 0 ? (
                  // Extension assigned + voicemail enabled, but no messages (fresh mailbox,
                  // or all voicemails were deleted). Same copy as the dashboard voicemail
                  // card for consistency. Applies to regular users (their mailbox) and
                  // admins/owners (the whole account) alike.
                  <div className="setting-hint">No voicemail messages found yet.</div>
                ) : (
                  mailboxes.map((m) => (
                    // Rendered as a div (not button) so the delete control can be a real
                    // nested button — a button inside a button is invalid HTML.
                    <div
                      key={m.mailbox}
                      role="button"
                      tabIndex={0}
                      className={`mailbox-pill ${selectedMailbox === m.mailbox ? 'active' : ''}`}
                      onClick={() => setSelectedMailbox(m.mailbox)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setSelectedMailbox(m.mailbox)
                        }
                      }}
                    >
                      {canDelete && (
                        <button
                          type="button"
                          className="mailbox-delete-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDeleteMailbox(m.mailbox)
                          }}
                          disabled={deletingMailbox === m.mailbox}
                          title="Delete all voicemails for this mailbox"
                          aria-label={`Delete all voicemails for mailbox ${m.mailbox}`}
                        >
                          <Trash size={13} />
                        </button>
                      )}
                      <div className="mailbox-pill-title">
                        {[m.mailbox, m.name].filter(Boolean).join(' ')}
                      </div>
                      <div className="mailbox-pill-sub">
                        {(m.inboxCount ?? 0) > 0 ? (
                          <>
                            <span className="mailbox-pill-new">{(m.inboxCount ?? 0).toLocaleString()} new</span>
                            <span> • {(m.oldCount ?? 0).toLocaleString()} old</span>
                          </>
                        ) : (
                          <>{(m.inboxCount ?? 0).toLocaleString()} new • {(m.oldCount ?? 0).toLocaleString()} old</>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
              {voicemailEnabled !== false && canSync !== false && mailboxes.length > 0 && (
                <div className="setting-hint" style={{ marginTop: 10 }}>
                  {selectedMailbox
                    ? isLoadingMessages
                      ? 'Loading messages…'
                      : `${messages.length.toLocaleString()} messages loaded for mailbox ${selectedMailbox}.`
                    : 'Select a mailbox to view messages.'}
                </div>
              )}
            </div>

            {selectedMailbox && (
              <div className="setting-item">
                <div className="setting-label">Messages</div>
                {messages.length === 0 ? (
                  <div className="setting-hint">No messages found.</div>
                ) : (
                  <div className="messages-grid">
                    <div className="messages-list">
                      {messages.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`message-row ${selectedMsg?.id === m.id ? 'active' : ''}`}
                          onClick={() => setSelectedMessageId(m.id)}
                        >
                          <div className="message-title">
                            {m.folder === 'INBOX' && <span className="vm-new-indicator" aria-label="New" />}
                            {formatListCaller(m)}
                          </div>
                          <div className="message-sub">
                            {fmtLocal(m.receivedAt, tz)}
                            {m.durationSeconds != null ? ` • ${m.durationSeconds}s` : ''}
                            {` • ${m.folder}/${m.msgId}`}
                          </div>
                        </button>
                      ))}
                    </div>

                    <div className="message-detail">
                      {canDelete && selectedMsg && (
                        <div className="detail-toolbar">
                          <button
                            type="button"
                            className="icon-danger-btn"
                            onClick={handleDeleteVoicemail}
                            disabled={isDeletingMessage}
                            title="Delete voicemail"
                            aria-label="Delete voicemail"
                          >
                            <Trash size={14} />
                          </button>
                        </div>
                      )}
                      {selectedMsg?.recordingPath ? (() => {
                        const detailAudioId = selectedMsg.id
                        return (
                          <div key={detailAudioId} className="voicemail-audio-wrap">
                            <div className="audio-player-container">
                              <button
                                type="button"
                                className={`audio-play-btn detail-audio-btn ${playingAudio === detailAudioId ? 'playing' : ''}`}
                                onClick={() => toggleAudio(detailAudioId)}
                                aria-label="Play audio"
                              >
                                {playingAudio === detailAudioId ? (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                                  </svg>
                                ) : (
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M8 5v14l11-7z" />
                                  </svg>
                                )}
                              </button>
                              <div className="audio-controls">
                                <div className="audio-time-display">
                                  <span className="time-current">
                                    {(() => {
                                      const current = audioTimes[detailAudioId]?.current ?? 0
                                      const mins = Math.floor(current / 60)
                                      const secs = Math.floor(current % 60)
                                      return `${mins}:${secs.toString().padStart(2, '0')}`
                                    })()}
                                  </span>
                                  <span className="time-separator">/</span>
                                  <span className="time-duration">
                                    {(() => {
                                      const duration = audioTimes[detailAudioId]?.duration ?? 0
                                      if (!Number.isFinite(duration) || duration <= 0) return '--:--'
                                      const mins = Math.floor(duration / 60)
                                      const secs = Math.floor(duration % 60)
                                      return `${mins}:${secs.toString().padStart(2, '0')}`
                                    })()}
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  className="audio-seek-bar"
                                  min={0}
                                  max={audioTimes[detailAudioId]?.duration || 100}
                                  value={audioTimes[detailAudioId]?.current || 0}
                                  onChange={(e) => handleSeek(detailAudioId, parseFloat(e.target.value))}
                                  step="0.1"
                                  disabled={
                                    !audioTimes[detailAudioId]?.duration ||
                                    audioTimes[detailAudioId]!.duration <= 0
                                  }
                                />
                              </div>
                            </div>
                            <audio
                              key={detailAudioId}
                              ref={(el) => {
                                if (el) {
                                  audioRefs.current[detailAudioId] = el
                                  if (el.readyState >= 1 && !loadedMetadataRef.current[detailAudioId]) handleLoadedMetadata(detailAudioId)
                                } else {
                                  delete audioRefs.current[detailAudioId]
                                  delete loadedMetadataRef.current[detailAudioId]
                                }
                              }}
                              preload="none"
                              onEnded={() => handleAudioEnded(detailAudioId)}
                              onTimeUpdate={() => handleTimeUpdate(detailAudioId)}
                              onLoadedMetadata={() => handleLoadedMetadata(detailAudioId)}
                              onDurationChange={() => handleDurationChange(detailAudioId)}
                              onError={() => setAudioLoadError('Unable to load audio. Check your connection or try again.')}
                            >
                              <source src={buildApiUrl(`/api/voicemail-audio/${selectedMsg.id}`, voicemailScope)} type="audio/wav" />
                            </audio>
                            {audioLoadError && (
                              <div className="setting-hint error" style={{ marginTop: 8 }}>{audioLoadError}</div>
                            )}
                          </div>
                        )
                      })() : (
                        <div className="setting-hint voicemail-no-audio">No recording available for this voicemail.</div>
                      )}

                      <div className="detail-block">
                        <div className="detail-label">Transcript</div>
                        <div className="detail-box">
                          {selectedMsg?.transcript
                            ? selectedMsg.transcript
                            : selectedMsg?.status === 'transcription_disabled'
                              ? 'Transcription disabled for this account.'
                              : 'Pending…'}
                        </div>
                      </div>
                      {selectedMsg?.error && (
                        <div className="setting-hint error" style={{ marginTop: 10 }}>
                          Error: {selectedMsg.error}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Settings section: only visible to users with voicemail.edit */}
        {canEdit && (
        <div className="settings-section">
          <div className="settings-card">
            <div className="setting-item" style={{ paddingTop: 0 }}>
              <div className="setting-label">Voicemail Settings</div>

              {saveMessage && <div className={`setting-hint ${saveMessageType === 'error' ? 'error' : ''}`}>{saveMessage}</div>}

              <div className="settings-grid">
                <div>
                  <div className="setting-label">Enable voicemail</div>
                  <label className="toggle-control">
                    <input
                      type="checkbox"
                      checked={Boolean(settingsForm.voicemail_enabled)}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, voicemail_enabled: e.target.checked }))}
                    />
                    <span className="toggle-slider" />
                    <span className="toggle-label">{settingsForm.voicemail_enabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>

                {/* Super-admin-only: toggle whether this account's voicemails get */}
                {/* transcribed by Whisper. Audio still syncs and plays either way. */}
                {isSuperAdmin(currentUser) && (
                  <div>
                    <div className="setting-label">Enable transcription</div>
                    <label className="toggle-control">
                      <input
                        type="checkbox"
                        checked={Boolean(settingsForm.voicemail_transcription_enabled)}
                        onChange={(e) =>
                          setSettingsForm((p) => ({ ...p, voicemail_transcription_enabled: e.target.checked }))
                        }
                        disabled={!settingsForm.voicemail_enabled}
                      />
                      <span className="toggle-slider" />
                      <span className="toggle-label">
                        {settingsForm.voicemail_transcription_enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </label>
                    <div className="setting-hint">
                      When off, voicemails still sync and play, but are not transcribed by Whisper.
                    </div>
                  </div>
                )}

                <div>
                  <div className="setting-label">Base path</div>
                  <input
                    type="text"
                    className="text-input"
                    value={String(settingsForm.voicemail_base_path || '')}
                    onChange={(e) => setSettingsForm((p) => ({ ...p, voicemail_base_path: e.target.value }))}
                    disabled={!settingsForm.voicemail_enabled}
                  />
                  <div className="setting-hint">Default: /var/spool/asterisk/voicemail</div>
                </div>

                <div>
                  <div className="setting-label">Context</div>
                  <input
                    type="text"
                    className="text-input"
                    value={String(settingsForm.voicemail_context || '')}
                    onChange={(e) => setSettingsForm((p) => ({ ...p, voicemail_context: e.target.value }))}
                    disabled={!settingsForm.voicemail_enabled}
                  />
                  <div className="setting-hint">Default: default</div>
                </div>

                <div>
                  <div className="setting-label">Sync interval (minutes)</div>
                  <input
                    type="number"
                    className="text-input"
                    min={1}
                    max={1440}
                    value={Number(settingsForm.voicemail_sync_interval_minutes || 5)}
                    onChange={(e) =>
                      setSettingsForm((p) => ({ ...p, voicemail_sync_interval_minutes: parseInt(e.target.value, 10) || 5 }))
                    }
                    disabled={!settingsForm.voicemail_enabled}
                  />
                  <div className="setting-hint">Default: 5</div>
                </div>
              </div>

              <div className="setting-hint" style={{ marginTop: 10 }}>
                <strong>Folders:</strong>{' '}
                {['INBOX', 'Old', 'Urgent'].map((f) => {
                  const checked = (settingsForm.voicemail_folders || []).includes(f)
                  return (
                    <label key={f} style={{ marginRight: 12 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSettingsForm((p) => {
                            const curr = Array.isArray(p.voicemail_folders) ? p.voicemail_folders : []
                            const next = e.target.checked ? Array.from(new Set([...curr, f])) : curr.filter((x) => x !== f)
                            return { ...p, voicemail_folders: next }
                          })
                        }}
                        disabled={!settingsForm.voicemail_enabled}
                        style={{ marginRight: 6 }}
                      />
                      {f}
                    </label>
                  )
                })}
              </div>

              <div className="setting-hint" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.6 }}>
                <strong>Sync schedule:</strong> {lastSync ? `Last: ${lastSync}` : 'Last: —'} • {nextSync ? `Next: ${nextSync}` : 'Next: —'}
                {lastResult?.error ? (
                  <span className="setting-hint error">
                    {' '}
                    • Last error: {String(lastResult.error)}{' '}
                    <button
                      type="button"
                      className="dismiss-error-btn"
                      onClick={handleClearLastError}
                      disabled={isClearingError}
                    >
                      {isClearingError ? '…' : 'Dismiss'}
                    </button>
                  </span>
                ) : null}
              </div>

              {/* Super-admin-only: per-extension-type voicemail auto-delete. Absent config = */}
              {/* OFF; deletions run once daily per account and never touch greetings. */}
              {isSuperAdmin(currentUser) && (
                <div className="auto-delete-section">
                  <div className="setting-label">Voicemail auto-delete</div>
                  <div className="setting-hint">
                    Automatically delete voicemails older than a chosen age, per extension type.
                    Runs once daily per account. Greetings are never affected.
                  </div>

                  <div className="settings-grid">
                    <div>
                      <div className="setting-label">Enable auto-delete</div>
                      <label className="toggle-control">
                        <input
                          type="checkbox"
                          checked={Boolean(settingsForm.voicemail_auto_delete_enabled)}
                          onChange={(e) =>
                            setSettingsForm((p) => ({ ...p, voicemail_auto_delete_enabled: e.target.checked }))
                          }
                        />
                        <span className="toggle-slider" />
                        <span className="toggle-label">
                          {settingsForm.voicemail_auto_delete_enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </label>
                    </div>

                    <div>
                      <div className="setting-label">Run time (daily)</div>
                      <input
                        type="time"
                        className="text-input"
                        value={String(settingsForm.voicemail_auto_delete_run_time || '03:00')}
                        onChange={(e) =>
                          setSettingsForm((p) => ({ ...p, voicemail_auto_delete_run_time: e.target.value || '03:00' }))
                        }
                        disabled={!settingsForm.voicemail_auto_delete_enabled}
                      />
                      <div className="setting-hint">Account local time.</div>
                    </div>
                  </div>

                  <div className="settings-grid">
                    {VM_AUTO_DELETE_TYPES.map(({ key, label }) => {
                      const types = settingsForm.voicemail_auto_delete_types as VmAutoDeleteTypesConfig
                      const cfg = types?.[key] || { enabled: false, days: DEFAULT_VM_AUTO_DELETE_DAYS }
                      const masterOff = !settingsForm.voicemail_auto_delete_enabled
                      const updateType = (change: Partial<{ enabled: boolean; days: number }>) =>
                        setSettingsForm((p) => {
                          const next = normalizeAutoDeleteTypes(p.voicemail_auto_delete_types)
                          next[key] = { ...next[key], ...change }
                          return { ...p, voicemail_auto_delete_types: next }
                        })
                      return (
                        <div key={key}>
                          <div className="setting-label">{label}</div>
                          <label className="toggle-control" style={{ marginBottom: 8 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(cfg.enabled)}
                              onChange={(e) => updateType({ enabled: e.target.checked })}
                              disabled={masterOff}
                            />
                            <span className="toggle-slider" />
                            <span className="toggle-label">{cfg.enabled ? 'On' : 'Off'}</span>
                          </label>
                          <div className="auto-delete-days">
                            <input
                              type="number"
                              className="text-input"
                              min={1}
                              max={3650}
                              value={Number(cfg.days ?? DEFAULT_VM_AUTO_DELETE_DAYS)}
                              onChange={(e) =>
                                updateType({ days: parseInt(e.target.value, 10) || DEFAULT_VM_AUTO_DELETE_DAYS })
                              }
                              disabled={masterOff || !cfg.enabled}
                            />
                            <span className="auto-delete-days-unit">days</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="setting-hint" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.6 }}>
                    <strong>Auto-delete schedule:</strong>{' '}
                    {autoDeleteLastRun ? `Last: ${autoDeleteLastRun}` : 'Last: —'} •{' '}
                    {autoDeleteNextRun ? `Next: ${autoDeleteNextRun}` : 'Next: —'}
                    {autoDeleteLastResult?.error ? (
                      <span className="setting-hint error"> • Last error: {String(autoDeleteLastResult.error)}</span>
                    ) : autoDeleteLastResult && typeof autoDeleteLastResult.deletedMessages === 'number' ? (
                      <span>
                        {' '}
                        • Last run removed {autoDeleteLastResult.deletedMessages} voicemail
                        {autoDeleteLastResult.deletedMessages === 1 ? '' : 's'}
                      </span>
                    ) : null}
                  </div>

                  <div className="form-actions" style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="danger-btn"
                      onClick={handleRunAutoDeleteNow}
                      disabled={isRunningAutoDelete || !canEdit || !savedAutoDeleteEnabled}
                      title={
                        !savedAutoDeleteEnabled
                          ? 'Enable and save auto-delete first'
                          : 'Runs the saved auto-delete configuration now'
                      }
                    >
                      {isRunningAutoDelete ? 'Running…' : 'Delete now'}
                    </button>
                  </div>
                </div>
              )}

              <div className="form-actions" style={{ marginTop: 12 }}>
                <button type="button" className="primary-btn" onClick={handleSaveSettings} disabled={isSaving || !canEdit}>
                  {isSaving ? 'Saving…' : 'Save voicemail settings'}
                </button>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* Email Notifications: only visible to users with voicemail.edit */}
        {canEdit && (
        <div className="settings-section">
          <div className="settings-card">
            <div className="setting-item" style={{ paddingTop: 0 }}>
              <div className="setting-label">Email Notifications</div>

              <div className="settings-grid">
                <div>
                  <div className="setting-label">Send email on new voicemail</div>
                  <label className="toggle-control">
                    <input
                      type="checkbox"
                      checked={Boolean(settingsForm.voicemail_email_enabled)}
                      onChange={(e) =>
                        setSettingsForm((p) => ({ ...p, voicemail_email_enabled: e.target.checked }))
                      }
                      disabled={
                        !settingsForm.voicemail_enabled ||
                        !settingsForm.voicemail_transcription_enabled
                      }
                    />
                    <span className="toggle-slider" />
                    <span className="toggle-label">
                      {settingsForm.voicemail_email_enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </label>
                  {settingsForm.voicemail_enabled && !settingsForm.voicemail_transcription_enabled && (
                    <div className="setting-hint">
                      Disabled because transcription is off. Voicemail emails embed the transcript.
                    </div>
                  )}
                </div>

                <div>
                  <div className="setting-label">Also send all voicemail emails to</div>
                  <select
                    className="text-input"
                    value={settingsForm.voicemail_email_extra_user_id || ''}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        voicemail_email_extra_user_id: e.target.value ? e.target.value : null,
                      }))
                    }
                    disabled={
                      !settingsForm.voicemail_enabled ||
                      !settingsForm.voicemail_transcription_enabled ||
                      !settingsForm.voicemail_email_enabled
                    }
                  >
                    <option value="">None</option>
                    {recipientUsers.map((u) => {
                      const fullName = `${u.firstName} ${u.lastName}`.trim()
                      const label = fullName ? `${fullName} (${u.email})` : u.email
                      return (
                        <option key={u.id} value={u.id}>
                          {label}
                        </option>
                      )
                    })}
                  </select>
                  <div className="setting-hint">
                    This user receives voicemail emails for every mailbox in the account, including
                    extensions with no assigned user.
                  </div>
                </div>
              </div>

              <div className="setting-hint" style={{ marginTop: 10, lineHeight: 1.6 }}>
                When enabled, WiseCall sends an email with the voicemail transcript to the user
                assigned to the receiving extension. Audio is not attached. Only voicemails
                received after enabling are notified — toggling off and on again will not send
                notifications for the gap.
              </div>

              <div className="form-actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={handleSaveSettings}
                  disabled={isSaving || !canEdit}
                >
                  {isSaving ? 'Saving…' : 'Save email settings'}
                </button>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>

      <style jsx>{`
        .settings-container {
          width: 100%;
          padding: 18px 32px 32px;
        }
        .page-header {
          margin-bottom: 24px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
        }
        .page-title {
          font-size: 17px;
          font-weight: 600;
          color: #2f2f2f;
          margin-bottom: 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
        }
        .header-actions {
          display: flex;
          gap: 12px;
          flex-wrap: wrap;
        }
        .settings-section {
          background: #ffffff;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          padding: 24px;
          margin-bottom: 24px;
        }
        .settings-card {
          display: flex;
          flex-direction: column;
          gap: 0;
        }
        .setting-item {
          padding: 18px 0;
          border-bottom: 1px solid #f1f1ef;
        }
        .setting-item:last-child {
          padding-bottom: 0;
          border-bottom: none;
        }
        .setting-label {
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 8px;
          letter-spacing: 0.4px;
          text-transform: uppercase;
        }
        .setting-hint {
          font-size: 12px;
          color: #787774;
          line-height: 1.5;
        }
        .setting-hint.error {
          color: #c0362c;
        }
        .dismiss-error-btn {
          margin-left: 8px;
          padding: 2px 8px;
          font-size: 12px;
          background: transparent;
          border: 1px solid #c0362c;
          color: #c0362c;
          border-radius: 4px;
          cursor: pointer;
        }
        .dismiss-error-btn:hover:not(:disabled) {
          background: rgba(192, 54, 44, 0.1);
        }
        .dismiss-error-btn:disabled {
          opacity: 0.7;
          cursor: not-allowed;
        }
        .settings-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          gap: 16px;
          margin-top: 12px;
        }
        .text-input {
          width: 100%;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          padding: 10px 12px;
          background: #ffffff;
          font-size: 13px;
        }
        .primary-btn {
          background: var(--app-accent);
          color: #fff;
          border: none;
          border-radius: 6px;
          padding: 12px 20px;
          font-size: 14px;
          cursor: pointer;
        }
        .primary-btn:hover:not(:disabled) {
          background: var(--app-accent-hover);
        }
        .primary-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .danger-btn {
          background: #b42318;
          color: #fff;
          border: none;
          border-radius: 6px;
          padding: 12px 20px;
          font-size: 14px;
          cursor: pointer;
        }
        .danger-btn:hover:not(:disabled) {
          background: #922016;
        }
        .danger-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .auto-delete-section {
          margin-top: 18px;
          padding-top: 16px;
          border-top: 1px solid #e9e9e7;
        }
        .auto-delete-days {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .auto-delete-days .text-input {
          width: 72px;
        }
        .auto-delete-days-unit {
          font-size: 12px;
          color: #787774;
        }
        .form-actions {
          display: flex;
          gap: 12px;
          justify-content: flex-end;
        }
        .mailbox-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
          gap: 10px;
        }
        .mailbox-pill {
          position: relative;
          text-align: left;
          border: 1px solid #e9e9e7;
          background: #fff;
          border-radius: 8px;
          padding: 10px 12px;
          cursor: pointer;
        }
        .mailbox-delete-btn {
          position: absolute;
          top: 6px;
          right: 6px;
          width: 24px;
          height: 24px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          background: #fff;
          color: #c0362c;
          cursor: pointer;
          opacity: 0;
          transition: opacity 0.12s ease, background 0.12s ease, border-color 0.12s ease;
        }
        .mailbox-pill:hover .mailbox-delete-btn,
        .mailbox-pill:focus-within .mailbox-delete-btn {
          opacity: 1;
        }
        .mailbox-delete-btn:hover:not(:disabled) {
          background: rgba(192, 54, 44, 0.08);
          border-color: rgba(192, 54, 44, 0.4);
        }
        .mailbox-delete-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .mailbox-pill.active {
          border-color: #3b82f6;
          box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.15);
        }
        .mailbox-pill-title {
          font-weight: 600;
          font-size: 14px;
          color: #37352f;
          padding-right: 26px;
        }
        .mailbox-pill-sub {
          font-size: 12px;
          color: #787774;
          margin-top: 4px;
        }
        .mailbox-pill-new {
          color: var(--app-accent);
          font-size: 12px;
          font-weight: 700;
        }
        .messages-grid {
          display: grid;
          grid-template-columns: 280px 1fr;
          gap: 14px;
        }
        .messages-list {
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: hidden;
          background: #fff;
          max-height: 520px;
          overflow-y: auto;
        }
        .message-row {
          width: 100%;
          text-align: left;
          padding: 10px 12px;
          border-bottom: 1px solid #f1f1ef;
          background: #fff;
          cursor: pointer;
        }
        .message-row.active {
          background: rgba(108, 99, 255, 0.05);
        }
        .message-title {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #37352f;
          font-size: 13px;
          font-weight: 600;
          margin-bottom: 4px;
        }
        .vm-new-indicator {
          flex-shrink: 0;
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--app-accent);
        }
        .message-sub {
          font-size: 12px;
          color: #787774;
        }
        .message-detail {
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          background: #fff;
          padding: 12px 14px;
        }
        .detail-toolbar {
          display: flex;
          justify-content: flex-end;
          margin-bottom: 6px;
        }
        .icon-danger-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          border-radius: 6px;
          border: 1px solid #e9e9e7;
          background: #fff;
          color: #c0362c;
          cursor: pointer;
          padding: 0;
          transition: background 0.15s ease, border-color 0.15s ease;
        }
        .icon-danger-btn:hover:not(:disabled) {
          background: rgba(192, 54, 44, 0.08);
          border-color: rgba(192, 54, 44, 0.4);
        }
        .icon-danger-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .detail-block {
          margin-top: 14px;
        }
        .detail-label {
          font-size: 13px;
          color: #37352f;
          font-weight: 600;
          margin-bottom: 6px;
        }
        .detail-box {
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 10px 12px;
          font-size: 13px;
          color: #37352f;
          white-space: pre-wrap;
          min-height: 76px;
          background: #fff;
        }
        .voicemail-audio-wrap {
          margin-top: 12px;
        }
        .voicemail-no-audio {
          margin-top: 12px;
        }
        .audio-player-container {
          display: flex;
          align-items: center;
          gap: 12px;
          width: 100%;
        }
        .audio-play-btn {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          border: 1px solid var(--app-accent);
          background: var(--app-accent);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.15s ease;
          padding: 0;
          outline: none;
          color: #ffffff;
        }
        .audio-play-btn:hover {
          background: var(--app-accent-hover);
          border-color: var(--app-accent-hover);
        }
        .audio-play-btn.playing {
          background: var(--app-accent-hover);
          border-color: var(--app-accent-hover);
        }
        .audio-play-btn svg {
          width: 14px;
          height: 14px;
        }
        .audio-controls {
          display: flex;
          flex-direction: column;
          gap: 6px;
          flex: 1;
        }
        .audio-time-display {
          display: flex;
          align-items: center;
          gap: 4px;
          font-size: 12px;
          color: var(--app-accent);
          font-variant-numeric: tabular-nums;
          min-width: 85px;
        }
        .time-current,
        .time-separator,
        .time-duration {
          color: var(--app-accent);
        }
        .time-current {
          font-weight: 500;
        }
        .audio-seek-bar {
          -webkit-appearance: none;
          appearance: none;
          width: 100%;
          height: 4px;
          border-radius: 2px;
          background: #e9e9e7;
          outline: none;
          cursor: pointer;
        }
        .audio-seek-bar::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 12px;
          height: 12px;
          border-radius: 50%;
          background: var(--app-accent);
          cursor: pointer;
        }
        .audio-seek-bar::-moz-range-thumb {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          background: var(--app-accent);
          border: none;
          cursor: pointer;
        }
        .toggle-control {
          display: inline-flex;
          align-items: center;
          gap: 10px;
        }
        .toggle-control input {
          display: none;
        }
        .toggle-slider {
          width: 36px;
          height: 20px;
          border-radius: 999px;
          background: #e9e9e7;
          position: relative;
          transition: all 0.2s;
        }
        .toggle-slider:before {
          content: '';
          position: absolute;
          top: 2px;
          left: 2px;
          width: 16px;
          height: 16px;
          background: #fff;
          border-radius: 999px;
          transition: all 0.2s;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
        }
        .toggle-control input:checked + .toggle-slider {
          background: var(--app-accent);
        }
        .toggle-control input:checked + .toggle-slider:before {
          transform: translateX(16px);
        }
        .toggle-label {
          font-size: 13px;
          color: #37352f;
          font-weight: 700;
        }
        @media (max-width: 980px) {
          .messages-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </DashboardLayout>
  )
}

