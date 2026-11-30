'use client'

import { useEffect, useMemo, useState, useRef, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { usePbxCallHistory, type PbxCall, type PbxCallHistoryParams } from '@/hooks/use-pbx-call-history'
import { useExtensionsList } from '@/hooks/use-extensions'
import { formatDateInTimezone, getCurrentLocalDateInTimezone } from '@/lib/timezone'
import { CALL_HISTORY_RECORDINGS_PERMISSION } from '@/lib/permission-definitions'
import { NO_EXTENSION_MESSAGE } from '@/lib/scope-messages'
import { ChevronLeft, ChevronRight } from 'lucide-react'

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v = e?.response?.data?.error ?? e?.response?.data?.message ?? e?.message ?? null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try { return v ? JSON.stringify(v) : fallback } catch { return fallback }
}

function formatDuration(sec: number): string {
  if (!sec || sec < 0) return '00:00:00'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':')
}

function formatDate(occurredAt: string | null | undefined, fallbackDate: string, timeZone: string): string {
  const normalizedOccurredAt = String(occurredAt || '').trim()
  // occurredAt is a true UTC instant computed by the backend from the CDR timezone; format it
  // in the requested timezone. If it is missing, show the raw PBX calldate as-is rather than
  // assuming it is UTC (which would double-shift the time).
  if (!normalizedOccurredAt) {
    return String(fallbackDate || '').trim()
  }

  return formatDateInTimezone(normalizedOccurredAt, timeZone || 'UTC', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

function getDefaultDateRange(timeZone: string): { start: string; end: string } {
  const today = getCurrentLocalDateInTimezone(timeZone || 'UTC')
  return { start: today, end: today }
}

const DISPOSITIONS = ['', 'ANSWERED', 'NO ANSWER', 'BUSY', 'FAILED'] as const

export default function PbxCallHistoryPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const userTimeZone = currentUser?.timezone || 'UTC'
  const { selectedUserId, selectedAccountId, isHydrated } = useAdminUser()
  const adminScope = { userId: selectedUserId, accountId: selectedAccountId }
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'call_history.view')
  const canViewRecordings = isSuperAdmin(currentUser) || hasPermission(myPermissions, CALL_HISTORY_RECORDINGS_PERMISSION)

  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [source, setSource] = useState('')
  const [destination, setDestination] = useState('')
  const [disposition, setDisposition] = useState('')
  const [page, setPage] = useState(1)
  const [fetchParams, setFetchParams] = useState<PbxCallHistoryParams | null>(null)
  const [hasInitializedDates, setHasInitializedDates] = useState(false)

  const { data, isLoading, isFetching, error } = usePbxCallHistory(fetchParams)
  const { data: extData } = useExtensionsList()

  const extMap = useMemo(() => {
    const map: Record<string, string> = {}
    if (extData?.extensions) {
      for (const ext of extData.extensions) {
        if (ext.extensionId && ext.name) map[ext.extensionId] = ext.name
      }
    }
    return map
  }, [extData])

  const [playingId, setPlayingId] = useState<string | null>(null)
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({})

  useEffect(() => {
    if (hasInitializedDates || !currentUser) return
    const defaults = getDefaultDateRange(userTimeZone)
    setStartDate(defaults.start)
    setEndDate(defaults.end)
    setFetchParams({
      startDate: defaults.start,
      endDate: defaults.end,
      timeZone: userTimeZone,
      page: 1,
      limit: 20,
      source: '',
      destination: '',
      disposition: '',
    })
    setHasInitializedDates(true)
  }, [currentUser, hasInitializedDates, userTimeZone])

  const handleFetch = useCallback(() => {
    setPage(1)
    setFetchParams({
      startDate,
      endDate,
      timeZone: userTimeZone,
      page: 1,
      limit: 20,
      source: source.trim(),
      destination: destination.trim(),
      disposition,
    })
  }, [startDate, endDate, userTimeZone, source, destination, disposition])

  useEffect(() => {
    if (!fetchParams) return
    setFetchParams(prev => prev ? { ...prev, page, timeZone: userTimeZone } : null)
  }, [page, userTimeZone])

  const toggleAudio = useCallback((uid: string, file: string) => {
    if (!canViewRecordings) return
    const existing = audioRefs.current[uid]

    Object.entries(audioRefs.current).forEach(([id, el]) => {
      if (id !== uid && el && !el.paused) {
        el.pause()
        el.currentTime = 0
      }
    })

    if (existing && !existing.paused) {
      existing.pause()
      setPlayingId(null)
      return
    }

    if (existing) {
      existing.play()
      setPlayingId(uid)
      return
    }

    const qs = new URLSearchParams({ file })
    if (selectedUserId) qs.set('userId', selectedUserId)
    if (selectedAccountId) qs.set('accountId', selectedAccountId)
    const url = `/api/pbx-recording?${qs.toString()}`
    const audio = new Audio(url)
    audioRefs.current[uid] = audio

    audio.addEventListener('ended', () => setPlayingId(null))

    audio.play()
    setPlayingId(uid)
  }, [canViewRecordings, selectedUserId, selectedAccountId])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isAllowed && !isPermsLoading) router.replace('/home')
  }, [status, isUserLoading, isAllowed, isPermsLoading, router])

  useEffect(() => {
    if (canViewRecordings) return
    Object.values(audioRefs.current).forEach(el => {
      if (el) {
        el.pause()
        el.currentTime = 0
      }
    })
    setPlayingId(null)
  }, [canViewRecordings])

  useEffect(() => {
    return () => {
      Object.values(audioRefs.current).forEach(el => {
        if (el) { el.pause(); el.src = '' }
      })
    }
  }, [])

  const isPageLoading =
    status === 'loading'
    || isUserLoading
    || isPermsLoading
    || !isHydrated
    || !hasInitializedDates

  if (status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  if (isPageLoading || (isLoading && !!fetchParams)) {
    return (
      <DashboardLayout>
        <div className="ext-container">
          <div className="loading-state">Loading Call History...</div>
        </div>
      </DashboardLayout>
    )
  }

  const errorMsg = error ? apiErrorMessage(error, 'Failed to load call history.') : null
  const calls = data?.calls || []
  const pagination = data?.pagination
  const totalPages = pagination?.totalPages || 0

  const isExtension = (num: string) => /^\d{3,5}$/.test(num)

  const renderNumber = (num: string, cdrName?: string) => {
    if (!num) return <span>{'\u2014'}</span>
    const name = (isExtension(num) && extMap[num]) || cdrName || ''
    if (name) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
          <span style={{ fontSize: '12px', fontWeight: 500, color: '#37352f' }}>{name}</span>
          <span style={{ fontSize: '11px', color: '#787774' }}>{num}</span>
        </div>
      )
    }
    return <span>{num}</span>
  }

  const dispositionBadge = (d: string) => {
    const upper = d.toUpperCase()
    let cls = 'badge-gray'
    if (upper === 'ANSWERED') cls = 'badge-green'
    else if (upper === 'NO ANSWER' || upper === 'BUSY' || upper === 'FAILED') cls = 'badge-red'
    return <span className={`disp-badge ${cls}`}>{d}</span>
  }

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Call History</h1>
            {pagination ? (
              <p className="page-subtitle">
                {pagination.total} record{pagination.total !== 1 ? 's' : ''} found
              </p>
            ) : null}
          </div>
        </div>

        {/* Filter Bar */}
        <div className="filter-bar">
          <div className="filter-row">
            <div className="filter-field">
              <label>From</label>
              <input
                type="date"
                className="text-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="filter-field">
              <label>To</label>
              <input
                type="date"
                className="text-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <div className="filter-field">
              <label>Source</label>
              <input
                type="text"
                className="text-input"
                placeholder="Filter by source..."
                value={source}
                onChange={(e) => setSource(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleFetch()}
              />
            </div>
            <div className="filter-field">
              <label>Destination</label>
              <input
                type="text"
                className="text-input"
                placeholder="Filter by destination..."
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleFetch()}
              />
            </div>
            <div className="filter-field">
              <label>Disposition</label>
              <select
                className="text-input"
                value={disposition}
                onChange={(e) => setDisposition(e.target.value)}
              >
                {DISPOSITIONS.map(d => (
                  <option key={d} value={d}>{d || 'All'}</option>
                ))}
              </select>
            </div>
            <div className="filter-field filter-action">
              <label>&nbsp;</label>
              <button className="primary-btn" onClick={handleFetch} disabled={isFetching}>
                {isFetching ? 'Loading...' : 'Update'}
              </button>
            </div>
          </div>
        </div>

        {errorMsg && <div className="notification error">{errorMsg}</div>}

        {!fetchParams ? (
          <div className="empty-state">
            <p>Select a date range and click Fetch to load call records.</p>
          </div>
        ) : calls.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>
              {data?.scope?.hasExtension === false
                ? NO_EXTENSION_MESSAGE
                : 'No call records found for the selected filters.'}
            </p>
          </div>
        ) : calls.length > 0 ? (
          <>
            <div className="table-wrap">
              <table className="ext-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Caller</th>
                    <th>Dialed</th>
                    <th>Callee</th>
                    <th>Duration</th>
                    <th>Disposition</th>
                    {canViewRecordings && <th style={{ textAlign: 'center', width: 100 }}>Recording</th>}
                  </tr>
                </thead>
                <tbody>
                  {calls.map((call) => {
                    const isPlaying = playingId === call.uniqueid
                    return (
                      <tr key={call.uniqueid}>
                        <td className="text-cell date-cell">{formatDate(call.occurredAt, call.calldate, userTimeZone)}</td>
                        <td className="text-cell">{renderNumber(call.callerNumber, call.callerName)}</td>
                        <td className="text-cell">{renderNumber(call.dialedNumber)}</td>
                        <td className="text-cell">{renderNumber(call.calleeNumber, call.calleeName)}</td>
                        <td className="text-cell mono">{formatDuration(call.billsec)}</td>
                        <td>{dispositionBadge(call.disposition)}</td>
                        {canViewRecordings && (
                          <td>
                            {call.hasRecording ? (
                              <div className="recording-cell">
                                <button
                                  type="button"
                                  className={`play-btn ${isPlaying ? 'playing' : ''}`}
                                  onClick={() => toggleAudio(call.uniqueid, call.recordingfile)}
                                  aria-label={isPlaying ? 'Stop' : 'Play recording'}
                                >
                                  {isPlaying ? (
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                                      <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                                    </svg>
                                  ) : (
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                                      <path d="M8 5v14l11-7z" />
                                    </svg>
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="no-rec">&mdash;</span>
                            )}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="pagination-bar">
                <button
                  className="ghost-btn pagination-btn"
                  disabled={page <= 1 || isFetching}
                  onClick={() => setPage(p => p - 1)}
                >
                  <ChevronLeft size={14} /> Previous
                </button>
                <span className="pagination-info">
                  Page {pagination?.page || 1} of {totalPages}
                </span>
                <button
                  className="ghost-btn pagination-btn"
                  disabled={page >= totalPages || isFetching}
                  onClick={() => setPage(p => p + 1)}
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            )}
          </>
        ) : null}
      </div>

      <style jsx>{`
        .ext-container { width: 100%; padding: 18px 32px 32px; font-family: inherit; }
        .page-header { margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; }

        .filter-bar { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
        .filter-row { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
        .filter-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .filter-field label { font-size: 11px; font-weight: 600; color: #787774; text-transform: uppercase; letter-spacing: 0.3px; }
        .filter-action { flex-shrink: 0; }

        .text-input { border: 1px solid #e9e9e7; border-radius: 7px; padding: 8px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; min-width: 130px; }
        .text-input:focus { outline: none; border-color: var(--app-accent); box-shadow: 0 0 0 2px var(--app-accent-ring); }

        .primary-btn { padding: 8px 18px; background: var(--app-accent); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }

        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; gap: 4px; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.5; cursor: not-allowed; }

        .notification { padding: 10px 16px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
        .notification.error { background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .loading-state { text-align: center; padding: 48px 0; color: #787774; font-size: 14px; }
        .empty-state { text-align: center; padding: 48px 0; color: #787774; font-size: 14px; }

        .table-wrap { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: auto; }
        .ext-table { width: 100%; border-collapse: collapse; font-size: 13px; font-family: inherit; }
        .ext-table th { text-align: left; padding: 10px 14px; font-weight: 600; color: #787774; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e9e9e7; background: #fafaf9; white-space: nowrap; }
        .ext-table td { padding: 10px 14px; border-bottom: 1px solid #f1f1ef; color: #37352f; }
        .ext-table tbody tr:last-child td { border-bottom: none; }
        .ext-table tbody tr:hover { background: #fafaf9; }

        .text-cell { font-size: 12px; white-space: nowrap; }
        .date-cell { font-variant-numeric: tabular-nums; }
        .mono { font-variant-numeric: tabular-nums; font-family: 'SF Mono', 'Menlo', 'Consolas', monospace; font-size: 12px; }

        .disp-badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 500; white-space: nowrap; }
        .badge-green { background: #dbf5e0; color: #1a7f37; }
        .badge-red { background: #fce8e6; color: #c0362c; }
        .badge-gray { background: #f1f1ef; color: #787774; }

        .recording-cell { display: flex; align-items: center; justify-content: center; }
        .play-btn { width: 32px; height: 32px; border-radius: 50%; border: 1px solid var(--app-accent); background: var(--app-accent); display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s ease; padding: 0; outline: none; color: #ffffff; }
        .play-btn:hover { background: var(--app-accent-hover); border-color: var(--app-accent-hover); }
        .play-btn:active { transform: scale(0.95); }
        .play-btn.playing { background: var(--app-accent-hover); border-color: var(--app-accent-hover); }
        .play-btn svg { width: 14px; height: 14px; }
        .no-rec { color: #c4c4c0; text-align: center; display: block; }

        .pagination-bar { display: flex; align-items: center; justify-content: center; gap: 16px; margin-top: 16px; }
        .pagination-info { font-size: 13px; color: #787774; }
        .pagination-btn { font-size: 12px; }
      `}</style>
    </DashboardLayout>
  )
}
