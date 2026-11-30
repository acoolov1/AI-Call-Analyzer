'use client'

import Link from 'next/link'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import {
  Inbox,
  Phone,
  PhoneCall,
  PhoneMissed,
  Radio,
  Clock3,
  CalendarCheck,
  CalendarX,
  RefreshCw,
  AlertTriangle,
  Flame,
} from 'lucide-react'
import DashboardLayout from '@/components/DashboardLayout'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { useUser } from '@/hooks/use-user'
import {
  useHomeSummary,
  type AccountHomeMember,
  type AccountHomeSummary,
  type HomeRecentCall,
  type UserHomeSummary,
} from '@/hooks/use-home-summary'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { canUseApp, isAdmin, isSuperAdmin } from '@/lib/permissions'
import {
  NO_EXTENSION_BANNER_MESSAGE,
  NO_EXTENSION_MESSAGE,
  NO_VOICEMAIL_EXTENSION_MESSAGE,
} from '@/lib/scope-messages'
import styles from './page.module.css'

type HomeVoicemailMailbox = {
  mailbox: string
  name?: string | null
  total?: number
  inboxCount?: number
  oldCount?: number
  lastReceivedAt?: string | null
}

type HomeVoicemailMessage = {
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

function formatDuration(totalSeconds: number) {
  const safe = Math.max(0, Number(totalSeconds) || 0)
  if (!safe) return '0s'
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  if (!minutes) return `${seconds}s`
  if (!seconds) return `${minutes}m`
  return `${minutes}m ${seconds}s`
}

function formatCallTime(occurredAt: string | null, timeZone: string) {
  if (!occurredAt) return 'Unknown time'
  const date = new Date(occurredAt)
  if (Number.isNaN(date.getTime())) return 'Unknown time'

  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function formatVoicemailTime(occurredAt: string | null | undefined, timeZone: string) {
  if (!occurredAt) return 'Unknown time'
  const date = new Date(occurredAt)
  if (Number.isNaN(date.getTime())) return 'Unknown time'

  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function formatVoicemailCaller(message: HomeVoicemailMessage) {
  const caller = String(message.callerId || '').trim()
  const mailbox = String(message.mailbox || '').trim()
  if (!caller) return mailbox || 'Unknown'
  const match = caller.match(/^"([^"]*)"\s*<([^>]+)>$/) || caller.match(/^<([^>]+)>\s*"([^"]*)"$/)
  if (match) {
    const name = String(match[1] || match[2] || '').trim()
    const number = String(match[2] || match[1] || '').trim()
    if (number === mailbox || /^\d{3,5}$/.test(number)) {
      return `${mailbox} ${name}`.trim() || caller
    }
  }
  return caller
}

function SummaryCard({
  icon,
  label,
  value,
}: {
  icon: ReactNode
  label: string
  value: string | number
}) {
  return (
    <div className={styles.summaryCard}>
      <div className={styles.summaryIcon}>{icon}</div>
      <div className={styles.summaryBody}>
        <div className={styles.summaryLabel}>{label}</div>
        <div className={styles.summaryValue}>{value}</div>
      </div>
    </div>
  )
}

function SummarySectionHeader({ label }: { label: string }) {
  return (
    <div className={styles.summarySectionHeader}>
      <span className={styles.summarySectionLabel}>{label}</span>
      <div className={styles.summarySectionLine} />
    </div>
  )
}

function RecentCallsSection({
  calls,
  timeZone,
  emptyText,
}: {
  calls: HomeRecentCall[]
  timeZone: string
  emptyText: string
}) {
  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className={styles.panelTitle}>Recent Calls</h2>
        </div>
        <Link href="/pbx-call-history" className={styles.panelLink}>
          Open call history
        </Link>
      </div>

      {calls.length === 0 ? (
        <div className={styles.emptyInline}>{emptyText}</div>
      ) : (
        <div className={styles.callList}>
          {calls.map((call) => (
            <div className={styles.callItem} key={call.id}>
              <div className={styles.callMain}>
                <div className={styles.callTitleRow}>
                  <div className={styles.callTitle}>{call.title}</div>
                  {call.disposition !== 'ANSWERED' ? (
                    <span className={`${styles.callStatus} ${styles.callStatusMissed}`}>Missed</span>
                  ) : null}
                </div>
                <div className={styles.callSubtitle}>{call.subtitle}</div>
              </div>
              <div className={styles.callMeta}>
                <div>{formatCallTime(call.occurredAt, timeZone)}</div>
                <div>{formatDuration(call.durationSeconds)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function initialsForMember(member: AccountHomeMember) {
  const parts = String(member.fullName || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const initials = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() || '').join('')
  return initials || '?'
}

function TeamSnapshotSection({
  teamMembers,
  emptyText,
  primaryLink,
  secondaryLink,
}: {
  teamMembers: AccountHomeMember[]
  emptyText: string
  primaryLink: { href: string; label: string }
  secondaryLink: { href: string; label: string }
}) {
  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className={styles.panelTitle}>Team Snapshot</h2>
        </div>
      </div>

      {teamMembers.length > 0 ? (
        <div className={styles.memberList}>
          {teamMembers.map((member) => (
            <div className={styles.memberRow} key={member.id}>
              <div className={styles.memberIdentity}>
                <div className={styles.memberAvatar}>{initialsForMember(member)}</div>
                <div className={styles.memberText}>
                  <div className={styles.memberName}>{member.fullName}</div>
                  <div className={styles.memberEmail}>{member.email}</div>
                </div>
              </div>
              <span className={`${styles.statusBadge} ${member.isOnline ? styles.statusOnline : styles.statusOffline}`}>
                {member.isOnline ? 'Online' : 'Offline'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.emptyInline}>{emptyText}</div>
      )}

      <div className={styles.quickLinks}>
        <Link href={primaryLink.href} className={styles.ghostBtn}>{primaryLink.label}</Link>
        <Link href={secondaryLink.href} className={styles.ghostBtn}>{secondaryLink.label}</Link>
      </div>
    </section>
  )
}

function HomeVoicemailSection({
  timeZone,
  viewedUserId,
  accountId,
  isSuperAdminPreview,
}: {
  timeZone: string
  viewedUserId: string | null
  accountId: string | null
  isSuperAdminPreview: boolean
}) {
  const previewScope = useMemo(
    () => (isSuperAdminPreview ? { userId: viewedUserId, accountId } : null),
    [isSuperAdminPreview, viewedUserId, accountId]
  )
  const buildVoicemailPath = useCallback((path: string) => {
    const withScope = isSuperAdminPreview
      ? `${path}${path.includes('?') ? '&' : '?'}scope=self`
      : path
    return previewScope ? buildApiUrl(withScope, previewScope) : withScope
  }, [isSuperAdminPreview, previewScope])

  const [mailboxes, setMailboxes] = useState<HomeVoicemailMailbox[]>([])
  const [selectedMailbox, setSelectedMailbox] = useState<string>('')
  const [messages, setMessages] = useState<HomeVoicemailMessage[]>([])
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null)
  const [isSyncing, setIsSyncing] = useState(false)
  // false = regular user with no voicemail-enabled extension assigned (nothing to sync).
  const [canSync, setCanSync] = useState(true)
  const [isLoadingMessages, setIsLoadingMessages] = useState(false)
  const [error, setError] = useState<string>('')
  const [playingAudio, setPlayingAudio] = useState<string | null>(null)
  const [audioLoadError, setAudioLoadError] = useState<string | null>(null)
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({})
  const loadedMetadataRef = useRef<Record<string, boolean>>({})
  const [audioTimes, setAudioTimes] = useState<Record<string, { current: number; duration: number }>>({})
  const selectedMailboxRef = useRef(selectedMailbox)
  selectedMailboxRef.current = selectedMailbox

  const fetchMailboxes = useCallback(async () => {
    const { data } = await apiClient.get(buildVoicemailPath('/api/v1/integrations/freepbx/voicemail/mailboxes-db'))
    const nextMailboxes = (data?.data?.mailboxes || []) as HomeVoicemailMailbox[]
    const nextCanSync = data?.data?.canSync !== false
    setCanSync(nextCanSync)
    setMailboxes(nextMailboxes)
    setSelectedMailbox((current) => {
      if (current && nextMailboxes.some((mailbox) => mailbox.mailbox === current)) {
        return current
      }
      return nextMailboxes[0]?.mailbox || ''
    })
    return { canSync: nextCanSync }
  }, [buildVoicemailPath])

  const fetchMessages = useCallback(async (mailbox: string) => {
    const { data } = await apiClient.get(
      buildVoicemailPath(
        `/api/v1/integrations/freepbx/voicemail/messages-db?mailbox=${encodeURIComponent(mailbox)}&limit=200&offset=0`
      )
    )
    const raw = (data?.data?.messages || []) as HomeVoicemailMessage[]
    const sorted = [...raw].sort((a, b) => {
      const aNew = a.folder === 'INBOX' ? 1 : 0
      const bNew = b.folder === 'INBOX' ? 1 : 0
      if (bNew !== aNew) return bNew - aNew
      const at = a.receivedAt ? new Date(a.receivedAt).getTime() : 0
      const bt = b.receivedAt ? new Date(b.receivedAt).getTime() : 0
      return bt - at
    })
    setMessages(sorted)
    setSelectedMessageId((current) => {
      if (current && sorted.some((message) => message.id === current)) {
        return current
      }
      return sorted[0]?.id ?? null
    })
  }, [buildVoicemailPath])

  useEffect(() => {
    let cancelled = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    const userUrl = previewScope ? buildApiUrl('/api/v1/user', previewScope) : '/api/v1/user'

    async function init() {
      setIsSyncing(true)
      setError('')

      let canSyncNow = true
      try {
        const res = await fetchMailboxes()
        canSyncNow = res.canSync
      } catch (e: any) {
        if (cancelled) return
        setError(e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to load voicemail')
      }

      // Nothing to sync for a user with no voicemail-enabled extension — just show the
      // current (empty) state instead of firing a pointless sync and polling.
      if (!canSyncNow) {
        if (!cancelled) setIsSyncing(false)
        return
      }

      apiClient.post(buildVoicemailPath('/api/v1/integrations/freepbx/voicemail/sync')).catch(() => {})

      function poll() {
        if (cancelled) return
        pollTimer = setTimeout(async () => {
          if (cancelled) return
          try {
            const { data } = await apiClient.get(userUrl)
            const inProgress = data?.data?.freepbxSettings?.voicemail_sync_in_progress
            if (cancelled) return
            if (!inProgress) {
              setIsSyncing(false)
              await fetchMailboxes()
              const mailbox = selectedMailboxRef.current
              if (mailbox) {
                await fetchMessages(mailbox)
              }
              return
            }
          } catch {}
          if (!cancelled) poll()
        }, 1000)
      }

      poll()
    }

    init()
    return () => {
      cancelled = true
      if (pollTimer) clearTimeout(pollTimer)
    }
  }, [buildVoicemailPath, fetchMailboxes, fetchMessages, previewScope])

  useEffect(() => {
    if (!selectedMailbox) {
      setMessages([])
      setSelectedMessageId(null)
      return
    }

    let cancelled = false
    async function load() {
      setIsLoadingMessages(true)
      setError('')
      try {
        await fetchMessages(selectedMailbox)
      } catch (e: any) {
        if (cancelled) return
        setError(e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Failed to load voicemail messages')
      } finally {
        if (!cancelled) setIsLoadingMessages(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [selectedMailbox, fetchMessages])

  useEffect(() => {
    setPlayingAudio(null)
    setAudioLoadError(null)
  }, [messages[0]?.id])

  const selectedMessage = useMemo(() => {
    if (selectedMessageId) {
      const found = messages.find((message) => message.id === selectedMessageId)
      if (found) return found
    }
    return messages[0] || null
  }, [messages, selectedMessageId])

  const selectedMailboxItem = useMemo(
    () => mailboxes.find((mailbox) => mailbox.mailbox === selectedMailbox) || null,
    [mailboxes, selectedMailbox]
  )

  useEffect(() => {
    const message = selectedMessage
    if (message?.id && message.durationSeconds != null && Number.isFinite(message.durationSeconds) && message.durationSeconds > 0) {
      setAudioTimes((prev) => {
        if (prev[message.id]?.duration && prev[message.id]!.duration > 0) return prev
        return { ...prev, [message.id]: { current: prev[message.id]?.current || 0, duration: message.durationSeconds! } }
      })
    }
  }, [selectedMessage?.id, selectedMessage?.durationSeconds])

  const handleAudioEnded = useCallback((audioId: string) => {
    if (playingAudio === audioId) setPlayingAudio(null)
    setAudioTimes((prev) => ({
      ...prev,
      [audioId]: { current: 0, duration: prev[audioId]?.duration || audioRefs.current[audioId]?.duration || 0 },
    }))
  }, [playingAudio])

  const handleTimeUpdate = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    setAudioTimes((prev) => ({
      ...prev,
      [audioId]: {
        current: audio.currentTime,
        duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (prev[audioId]?.duration || 0),
      },
    }))
  }, [])

  const handleLoadedMetadata = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    loadedMetadataRef.current[audioId] = true
    setAudioTimes((prev) => {
      const duration = audio.duration
      if (prev[audioId]?.duration === duration) return prev
      return { ...prev, [audioId]: { current: prev[audioId]?.current || 0, duration } }
    })
  }, [])

  const handleDurationChange = useCallback((audioId: string) => {
    const audio = audioRefs.current[audioId]
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    setAudioTimes((prev) => {
      const duration = audio.duration
      if (prev[audioId]?.duration === duration) return prev
      return { ...prev, [audioId]: { current: prev[audioId]?.current || 0, duration } }
    })
  }, [])

  const handleSeek = useCallback((audioId: string, value: number) => {
    const audio = audioRefs.current[audioId]
    if (!audio) return
    audio.currentTime = value
    setAudioTimes((prev) => ({
      ...prev,
      [audioId]: { ...prev[audioId], current: value, duration: prev[audioId]?.duration || audio.duration || 0 },
    }))
  }, [])

  const toggleAudio = useCallback(async (audioId: string) => {
    const audio = audioRefs.current[audioId]
    Object.entries(audioRefs.current).forEach(([id, el]) => {
      if (id !== audioId && el && !el.paused) {
        el.pause()
        el.currentTime = 0
      }
    })

    if (audio?.paused) {
      const message = messages.find((item) => item.id === audioId)
      const patchUrl = buildVoicemailPath(`/api/v1/integrations/freepbx/voicemail/messages/${audioId}`)
      setAudioLoadError(null)

      if (message?.folder === 'INBOX') {
        setMessages((prev) => prev.map((item) => (item.id === audioId ? { ...item, folder: 'Old' } : item)))
      }

      try {
        await apiClient.patch(patchUrl, { listened: true })
        if (message?.mailbox) {
          setMailboxes((prev) =>
            prev.map((mailbox) =>
              mailbox.mailbox === message.mailbox
                ? {
                    ...mailbox,
                    inboxCount: Math.max(0, (mailbox.inboxCount ?? 0) - 1),
                    oldCount: (mailbox.oldCount ?? 0) + 1,
                  }
                : mailbox
            )
          )
        }
      } catch {
        if (message?.folder === 'INBOX') {
          setMessages((prev) => prev.map((item) => (item.id === audioId ? { ...item, folder: 'INBOX' } : item)))
        }
      }

      if (audio) {
        await audio.play()
        setPlayingAudio(audioId)
      }
      return
    }

    if (audio) {
      audio.pause()
      setPlayingAudio(null)
    }
  }, [buildVoicemailPath, messages])

  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className={styles.panelTitle}>My Voicemail</h2>
        </div>
      </div>

      {error ? <div className={styles.notificationErrorInline}>{error}</div> : null}

      {mailboxes.length === 0 ? (
        <div className={styles.emptyInline}>
          {canSync ? 'No voicemail messages found yet.' : NO_VOICEMAIL_EXTENSION_MESSAGE}
        </div>
      ) : selectedMailbox ? (
        <div className={styles.vmSection}>
          <div className={styles.vmSectionLabel}>
            {isLoadingMessages
              ? 'Loading messages...'
              : `${messages.length.toLocaleString()} messages${selectedMailboxItem?.name ? ` for ${selectedMailboxItem.name}` : ''}.`}
          </div>

          {messages.length === 0 ? (
            <div className={styles.emptyInline}>No messages found for this mailbox.</div>
          ) : (
            <>
              <div className={styles.vmMessageList}>
                {messages.map((message) => (
                  <button
                    key={message.id}
                    type="button"
                    className={`${styles.vmMessageRow} ${selectedMessage?.id === message.id ? styles.vmMessageRowActive : ''}`}
                    onClick={() => setSelectedMessageId(message.id)}
                  >
                    <div className={styles.vmMessageTitle}>
                      {message.folder === 'INBOX' ? <span className={styles.vmNewDot} aria-label="New" /> : null}
                      {formatVoicemailCaller(message)}
                    </div>
                    <div className={styles.vmMessageMeta}>
                      {formatVoicemailTime(message.receivedAt, timeZone)}
                      {message.durationSeconds != null ? ` • ${formatDuration(message.durationSeconds)}` : ''}
                      {` • ${message.folder}/${message.msgId}`}
                    </div>
                  </button>
                ))}
              </div>

              {selectedMessage ? (
                <div className={styles.vmDetail}>
                  {selectedMessage.recordingPath ? (
                    <div className={styles.vmAudioWrap}>
                      <div className={styles.vmAudioPlayer}>
                        <button
                          type="button"
                          className={`${styles.vmPlayButton} ${playingAudio === selectedMessage.id ? styles.vmPlayButtonPlaying : ''}`}
                          onClick={() => toggleAudio(selectedMessage.id)}
                          aria-label="Play audio"
                        >
                          {playingAudio === selectedMessage.id ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M8 5v14l11-7z" />
                            </svg>
                          )}
                        </button>

                        <div className={styles.vmAudioControls}>
                          <div className={styles.vmAudioTime}>
                            <span className={styles.vmAudioTimeCurrent}>
                              {(() => {
                                const current = audioTimes[selectedMessage.id]?.current ?? 0
                                const mins = Math.floor(current / 60)
                                const secs = Math.floor(current % 60)
                                return `${mins}:${secs.toString().padStart(2, '0')}`
                              })()}
                            </span>
                            <span className={styles.vmAudioTimeSeparator}>/</span>
                            <span className={styles.vmAudioTimeDuration}>
                              {(() => {
                                const duration = audioTimes[selectedMessage.id]?.duration ?? 0
                                if (!Number.isFinite(duration) || duration <= 0) return '--:--'
                                const mins = Math.floor(duration / 60)
                                const secs = Math.floor(duration % 60)
                                return `${mins}:${secs.toString().padStart(2, '0')}`
                              })()}
                            </span>
                          </div>
                          <input
                            type="range"
                            className={styles.vmSeekBar}
                            min={0}
                            max={audioTimes[selectedMessage.id]?.duration || 100}
                            value={audioTimes[selectedMessage.id]?.current || 0}
                            onChange={(event) => handleSeek(selectedMessage.id, parseFloat(event.target.value))}
                            step="0.1"
                            disabled={!audioTimes[selectedMessage.id]?.duration || audioTimes[selectedMessage.id]!.duration <= 0}
                          />
                        </div>
                      </div>

                      <audio
                        key={selectedMessage.id}
                        ref={(element) => {
                          if (element) {
                            audioRefs.current[selectedMessage.id] = element
                            if (element.readyState >= 1 && !loadedMetadataRef.current[selectedMessage.id]) {
                              handleLoadedMetadata(selectedMessage.id)
                            }
                          } else {
                            delete audioRefs.current[selectedMessage.id]
                            delete loadedMetadataRef.current[selectedMessage.id]
                          }
                        }}
                        preload="none"
                        onEnded={() => handleAudioEnded(selectedMessage.id)}
                        onTimeUpdate={() => handleTimeUpdate(selectedMessage.id)}
                        onLoadedMetadata={() => handleLoadedMetadata(selectedMessage.id)}
                        onDurationChange={() => handleDurationChange(selectedMessage.id)}
                        onError={() => setAudioLoadError('Unable to load audio. Check your connection or try again.')}
                      >
                        <source src={buildVoicemailPath(`/api/voicemail-audio/${selectedMessage.id}`)} type="audio/wav" />
                      </audio>

                      {audioLoadError ? <div className={styles.notificationErrorInline}>{audioLoadError}</div> : null}
                    </div>
                  ) : (
                    <div className={`${styles.emptyInline} ${styles.vmNoAudio}`}>No recording available for this voicemail.</div>
                  )}

                  <div className={styles.vmDetailBlock}>
                    <div className={styles.vmTranscriptLabel}>Transcript</div>
                    <div className={styles.vmTranscriptBox}>
                      {selectedMessage.transcript
                        ? selectedMessage.transcript
                        : selectedMessage.status === 'transcription_disabled'
                          ? 'Transcription disabled for this account.'
                          : 'Pending…'}
                    </div>
                  </div>
                  {selectedMessage.error ? <div className={styles.notificationErrorInline}>Error: {selectedMessage.error}</div> : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className={styles.emptyInline}>Select a mailbox to view messages.</div>
      )}
    </section>
  )
}

function AccountHome({
  summary,
  isSuperAdminPreview,
}: {
  summary: AccountHomeSummary
  isSuperAdminPreview: boolean
}) {
  return (
    <>
      <SummarySectionHeader label="Phone System" />
      <div className={`${styles.summaryGrid} ${styles.summaryGridFive}`}>
        <SummaryCard icon={<Phone size={20} />} label="Extensions" value={summary.kpis.extensionsTotal} />
        <SummaryCard icon={<Radio size={20} />} label="Online Now" value={summary.kpis.extensionsOnline} />
        <SummaryCard icon={<Inbox size={20} />} label="New Voicemails" value={summary.kpis.newVoicemails} />
        <SummaryCard icon={<PhoneCall size={20} />} label="Calls Today" value={summary.kpis.callsToday} />
        <SummaryCard icon={<PhoneMissed size={20} />} label="Missed Calls Today" value={summary.kpis.missedCallsToday} />
      </div>

      {summary.interactionKpis && (
        <>
          <SummarySectionHeader label="AI Insights" />
          <div className={`${styles.summaryGrid} ${styles.summaryGridFive}`}>
            <SummaryCard icon={<CalendarCheck size={20} />} label="Bookings Today" value={summary.interactionKpis.bookingsToday} />
            <SummaryCard icon={<CalendarX size={20} />} label="Cancelations Today" value={summary.interactionKpis.cancelationsToday} />
            <SummaryCard icon={<RefreshCw size={20} />} label="Rescheduled Today" value={summary.interactionKpis.rescheduledToday} />
            <SummaryCard icon={<AlertTriangle size={20} />} label="Issues Today" value={summary.interactionKpis.issuesToday} />
            <SummaryCard icon={<Flame size={20} />} label="Urgent Topics" value={summary.interactionKpis.urgentTopicsToday} />
          </div>
        </>
      )}

      <div className={styles.contentGrid}>
        <RecentCallsSection
          calls={summary.recentCalls}
          timeZone={summary.context.timeZone}
          emptyText="No recent calls matched the current account scope."
        />

        <div className={styles.sideColumn}>
          <HomeVoicemailSection
            timeZone={summary.context.timeZone}
            viewedUserId={summary.context.viewedUserId}
            accountId={summary.context.accountId}
            isSuperAdminPreview={isSuperAdminPreview}
          />

          <TeamSnapshotSection
            teamMembers={summary.secondary.teamMembers}
            emptyText="No account users are available for this snapshot yet."
            primaryLink={{ href: '/extensions', label: 'Extensions' }}
            secondaryLink={{ href: '/voicemail', label: 'Voicemail' }}
          />
        </div>
      </div>
    </>
  )
}

function UserHome({
  summary,
  isSuperAdminPreview,
}: {
  summary: UserHomeSummary
  isSuperAdminPreview: boolean
}) {
  return (
    <>
      <SummarySectionHeader label="Phone System" />
      <div className={`${styles.summaryGrid} ${styles.summaryGridFour}`}>
        <SummaryCard
          icon={<Phone size={20} />}
          label="My Extension"
          value={summary.kpis.myExtension || '—'}
        />
        <SummaryCard icon={<PhoneCall size={20} />} label="My Calls Today" value={summary.kpis.myCallsToday} />
        <SummaryCard icon={<PhoneMissed size={20} />} label="Missed Calls Today" value={summary.kpis.myMissedCallsToday} />
        <SummaryCard icon={<Inbox size={20} />} label="New Voicemails" value={summary.kpis.myNewVoicemails} />
      </div>

      {summary.interactionKpis && (
        <>
          <SummarySectionHeader label="AI Insights" />
          <div className={`${styles.summaryGrid} ${styles.summaryGridFive}`}>
            <SummaryCard icon={<CalendarCheck size={20} />} label="Bookings Today" value={summary.interactionKpis.bookingsToday} />
            <SummaryCard icon={<CalendarX size={20} />} label="Cancelations Today" value={summary.interactionKpis.cancelationsToday} />
            <SummaryCard icon={<RefreshCw size={20} />} label="Rescheduled Today" value={summary.interactionKpis.rescheduledToday} />
            <SummaryCard icon={<AlertTriangle size={20} />} label="Issues Today" value={summary.interactionKpis.issuesToday} />
            <SummaryCard icon={<Flame size={20} />} label="Urgent Topics" value={summary.interactionKpis.urgentTopicsToday} />
          </div>
        </>
      )}

      <div className={styles.contentGrid}>
        <RecentCallsSection
          calls={summary.recentCalls}
          timeZone={summary.context.timeZone}
          emptyText={
            summary.kpis.myExtensionCount === 0
              ? NO_EXTENSION_MESSAGE
              : 'No recent calls matched this user’s PBX identity.'
          }
        />

        <div className={styles.sideColumn}>
          <HomeVoicemailSection
            timeZone={summary.context.timeZone}
            viewedUserId={summary.context.viewedUserId}
            accountId={summary.context.accountId}
            isSuperAdminPreview={isSuperAdminPreview}
          />

          <TeamSnapshotSection
            teamMembers={summary.secondary.teamMembers}
            emptyText="No account users are available for this snapshot yet."
            primaryLink={{ href: '/pbx-call-history', label: 'Call History' }}
            secondaryLink={{ href: '/voicemail', label: 'Voicemail' }}
          />
        </div>
      </div>
    </>
  )
}

export default function HomePage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { isHydrated } = useAdminUser()
  const hasHomeAccess = useMemo(() => canUseApp(currentUser), [currentUser])
  const isPreviewingAsSuperAdmin = useMemo(() => isSuperAdmin(currentUser), [currentUser])
  const isPageLoading = status === 'loading' || isUserLoading || !isHydrated
  const { data: summary, isLoading, error } = useHomeSummary(status === 'authenticated' && hasHomeAccess && isHydrated)
  // A regular user with no extension assigned yet: show one clear message instead of the
  // generic "provisioning" banner (which masks the real reason) or technical warnings.
  const hasNoExtension = useMemo(
    () => summary?.viewType === 'user' && (summary as UserHomeSummary).kpis.myExtensionCount === 0,
    [summary]
  )
  const shouldShowProvisioningNotice = useMemo(
    () => !isAdmin(currentUser) && !hasNoExtension && (summary?.warnings || []).length > 0,
    [currentUser, hasNoExtension, summary?.warnings]
  )

  if (isPageLoading || (status === 'authenticated' && hasHomeAccess && isHydrated && isLoading && !summary)) {
    return (
      <DashboardLayout>
        <div className={styles.homeContainer}>
          <div className={styles.loadingState}>Loading Home...</div>
        </div>
      </DashboardLayout>
    )
  }

  if (status === 'unauthenticated') {
    router.replace('/login')
    return null
  }

  if (!hasHomeAccess) {
    router.replace('/login')
    return null
  }

  const title =
    summary?.viewType === 'account'
      ? (summary.context.accountName || summary.context.viewedUserName)
      : summary?.viewType === 'user'
        ? summary.context.viewedUserName
        : 'Home'

  // Same friendly, client-facing subtitle for every dashboard view (account + user).
  const subtitle =
    summary?.viewType === 'account' || summary?.viewType === 'user'
      ? 'A quick look at your calls and voicemail.'
      : ''

  return (
    <DashboardLayout>
      <div className={styles.homeContainer}>
        <div className={styles.pageHeader}>
          <div>
            <h1 className={styles.pageTitle}>{title}</h1>
            {subtitle ? <p className={styles.pageSubtitle}>{subtitle}</p> : null}
          </div>
        </div>

        {error ? (
          <div className={`${styles.notification} ${styles.notificationError}`}>
            {(error as any)?.response?.data?.error || (error as Error).message || 'Failed to load home summary.'}
          </div>
        ) : null}

        {hasNoExtension ? (
          <div className={`${styles.notification} ${styles.notificationWarning}`}>
            {NO_EXTENSION_BANNER_MESSAGE}
          </div>
        ) : shouldShowProvisioningNotice ? (
          <div className={`${styles.notification} ${styles.notificationWarning}`}>
            We are provisioning your service
          </div>
        ) : (
          (summary?.warnings || []).map((warning) => (
            <div className={`${styles.notification} ${styles.notificationWarning}`} key={warning}>
              {warning}
            </div>
          ))
        )}

        {summary?.viewType === 'empty' ? (
          <div className={styles.emptyState}>
            <Clock3 size={18} />
            <div className={styles.emptyStateTitle}>No account selected</div>
            <p>{summary.message}</p>
          </div>
        ) : summary?.viewType === 'account' ? (
          <AccountHome summary={summary} isSuperAdminPreview={isPreviewingAsSuperAdmin} />
        ) : summary?.viewType === 'user' ? (
          <UserHome summary={summary} isSuperAdminPreview={isPreviewingAsSuperAdmin} />
        ) : null}
      </div>
    </DashboardLayout>
  )
}
