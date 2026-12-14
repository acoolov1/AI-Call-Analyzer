'use client'

import { useState } from 'react'
import type { AsteriskServer } from '@wisecall/types'
import StatusDot from '@/components/ui/StatusDot'
import { useServerSectionStatus } from '@/hooks/use-asterisk-section-status'
import {
  useServerLogs,
  useServerLogTail,
  useSetServerDebugLogging,
  useSetServerLogRotation,
  useSetServerLogAlert,
} from '@/hooks/use-asterisk-server-logs'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

function humanSize(bytes: number | null): string {
  if (bytes == null) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

const shortDate = (ms: number | null): string =>
  ms == null ? '' : new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/**
 * Per-server Logs section (nested in the server card, between Fail2ban and SIP Settings). Read-only:
 * lists the logs Asterisk is currently writing (+ a couple of OS logs) with live sizes, and a
 * per-log button tails the latest output on demand. Mirrors the compact Firewall/Trunks styling.
 * Collapsed by default; only queries the box when expanded.
 */
export default function ServerLogsCard({ server, canEdit }: { server: AsteriskServer; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const [tailKey, setTailKey] = useState<string | null>(null)
  const { data, isLoading, error } = useServerLogs(server.id, { enabled: open })
  const { data: tail, isFetching: tailFetching, error: tailError, refetch: refetchTail } =
    useServerLogTail(server.id, open ? tailKey : null)

  const { data: section } = useServerSectionStatus(server.id)
  const setDebug = useSetServerDebugLogging(server.id)
  const setRotation = useSetServerLogRotation(server.id)
  const setAlert = useSetServerLogAlert(server.id)
  const [editingRot, setEditingRot] = useState(false)
  const [sizeInput, setSizeInput] = useState('100')
  const [keepInput, setKeepInput] = useState('10')
  const [editingAlert, setEditingAlert] = useState(false)
  const [alertInput, setAlertInput] = useState('5')

  const logs = data?.logs || []
  const debug = data?.debug
  const rotation = data?.rotation
  const alertGb = data?.alertBytes != null ? Math.round((data.alertBytes / (1024 * 1024 * 1024)) * 10) / 10 : null
  const logsDotState: 'on' | 'warn' | 'off' = section?.logs?.state ?? 'off'
  const logsDotTitle =
    logsDotState === 'on' ? 'logs healthy (rotation on, size ok)'
      : logsDotState === 'warn' ? 'check logs (rotation missing or size over alert threshold)'
        : 'logs status unknown'

  const startEditRotation = () => {
    setSizeInput(String(rotation?.sizeMB ?? 100))
    setKeepInput(String(rotation?.keep ?? 10))
    setEditingRot(true)
  }
  const saveRotation = () => {
    const sizeMB = Math.round(Number(sizeInput))
    const keep = Math.round(Number(keepInput))
    if (!Number.isFinite(sizeMB) || sizeMB < 1 || sizeMB > 10000) return
    if (!Number.isFinite(keep) || keep < 0 || keep > 100) return
    setRotation.mutate({ sizeMB, keep }, { onSuccess: () => setEditingRot(false) })
  }
  const toggleDebug = () => {
    if (!debug) return
    if (debug.enabled) {
      if (!window.confirm('Disable full debug logging and delete its wisecall-debug.log files?')) return
      setDebug.mutate(false)
    } else {
      if (!window.confirm('Enable full debug logging? It is very verbose and can grow quickly (rotation caps it).')) return
      setDebug.mutate(true)
    }
  }
  const startEditAlert = () => {
    setAlertInput(String(alertGb ?? 5))
    setEditingAlert(true)
  }
  const saveAlert = () => {
    const gb = Number(alertInput)
    if (!Number.isFinite(gb) || gb < 1 || gb > 500) return
    setAlert.mutate(gb, { onSuccess: () => setEditingAlert(false) })
  }

  return (
    <div className="lg-sec">
      <div className="lg-head">
        <StatusDot state={logsDotState} title={logsDotTitle} />
        <span className="lg-title">Logs</span>
        {open && data && logs.length > 0 && <span className="lg-meta">{logs.length} logs</span>}
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div className="lg-body">
          {isLoading ? (
            <div className="muted">Reading logs over SSH…</div>
          ) : error ? (
            <div className="err">{errMessage(error, 'Failed to read logs from the box.')}</div>
          ) : (
            <>
              {data?.logDir && (
                <div className="dir-hdr">
                  <span className="mono">{data.logDir}</span>
                  {data.logDirSizeBytes != null && <span className="dir-size">· {humanSize(data.logDirSizeBytes)} total</span>}
                </div>
              )}

              <div className="ctrls">
                <div className="ctrl-row">
                  <span className="ctrl-label">Rotation</span>
                  {editingRot ? (
                    <span className="ctrl-edit">
                      <input
                        className="num"
                        value={sizeInput}
                        onChange={(e) => setSizeInput(e.target.value.replace(/[^\d]/g, ''))}
                        inputMode="numeric"
                        aria-label="size cap in MB"
                      />
                      <span className="unit">MB ×</span>
                      <input
                        className="num"
                        value={keepInput}
                        onChange={(e) => setKeepInput(e.target.value.replace(/[^\d]/g, ''))}
                        inputMode="numeric"
                        aria-label="kept copies"
                      />
                      <span className="unit">copies</span>
                      <button className="txt view" onClick={saveRotation} disabled={setRotation.isPending}>
                        {setRotation.isPending ? 'saving…' : 'save'}
                      </button>
                      <button className="txt" onClick={() => setEditingRot(false)} disabled={setRotation.isPending}>
                        cancel
                      </button>
                    </span>
                  ) : (
                    <>
                      <span className="ctrl-val">
                        {rotation?.present
                          ? `${rotation.sizeMB} MB × ${rotation.keep} copies, compressed`
                          : 'not configured'}
                      </span>
                      {canEdit && <button className="txt" onClick={startEditRotation}>edit</button>}
                    </>
                  )}
                </div>

                <div className="ctrl-row">
                  <span className="ctrl-label">Alert at</span>
                  {editingAlert ? (
                    <span className="ctrl-edit">
                      <input
                        className="num"
                        value={alertInput}
                        onChange={(e) => setAlertInput(e.target.value.replace(/[^\d]/g, ''))}
                        inputMode="numeric"
                        aria-label="alert threshold in GB"
                      />
                      <span className="unit">GB total</span>
                      <button className="txt view" onClick={saveAlert} disabled={setAlert.isPending}>
                        {setAlert.isPending ? 'saving…' : 'save'}
                      </button>
                      <button className="txt" onClick={() => setEditingAlert(false)} disabled={setAlert.isPending}>
                        cancel
                      </button>
                    </span>
                  ) : (
                    <>
                      <span className="ctrl-val">{alertGb != null ? `${alertGb} GB total` : '—'}</span>
                      {canEdit && <button className="txt" onClick={startEditAlert}>edit</button>}
                    </>
                  )}
                </div>

                <div className="ctrl-row">
                  <span className="ctrl-label">Full debug</span>
                  <span className="ctrl-val">
                    {debug?.enabled ? 'on · wisecall-debug.log' : 'off'}
                  </span>
                  {canEdit && (
                    <button className="txt view" onClick={toggleDebug} disabled={setDebug.isPending}>
                      {setDebug.isPending ? 'working…' : debug?.enabled ? 'disable' : 'enable'}
                    </button>
                  )}
                </div>
                {(setRotation.error || setDebug.error || setAlert.error) && (
                  <div className="err sm">
                    {errMessage(setRotation.error || setDebug.error || setAlert.error, 'Action failed.')}
                  </div>
                )}
              </div>

              <div className="rows">
                {logs.length === 0 ? (
                  <div className="muted sm">No logs found.</div>
                ) : (
                  logs.map((l) => (
                    <div key={l.key} className="row" title={l.mtime ? `modified ${new Date(l.mtime).toLocaleString()}` : undefined}>
                      <span className="mono name">{l.name}</span>
                      <span className="meta">{l.levels}</span>
                      <span className="size">
                        {l.liveBytes == null && (!l.archives || l.archives.length === 0) ? (
                          '—'
                        ) : l.archives && l.archives.length > 0 ? (
                          <>{humanSize(l.liveBytes)} live · {humanSize(l.totalBytes)} total</>
                        ) : (
                          humanSize(l.liveBytes)
                        )}
                      </span>
                      <button
                        className="txt view"
                        onClick={() => setTailKey((k) => (k === l.key ? null : l.key))}
                      >
                        {tailKey === l.key ? 'hide' : 'view'}
                      </button>
                    </div>
                  ))
                )}
              </div>

              {tailKey && (
                <div className="tail-out">
                  <div className="tail-bar">
                    <span className="tail-title mono">tail · {tailKey}</span>
                    <button className="txt" onClick={() => refetchTail()} disabled={tailFetching}>
                      {tailFetching ? 'refreshing…' : 'refresh'}
                    </button>
                  </div>
                  {tailFetching && !tail ? (
                    <div className="muted">Reading {tailKey} over SSH…</div>
                  ) : tailError ? (
                    <div className="err">{errMessage(tailError, 'Failed to read log output.')}</div>
                  ) : (
                    <pre className="tail-pre">{tail?.output || '(empty)'}</pre>
                  )}
                  {(() => {
                    const archives = logs.find((l) => l.key === tailKey)?.archives || []
                    if (archives.length === 0) return null
                    return (
                      <div className="arch">
                        <div className="arch-title">Archives</div>
                        {archives.map((a) => (
                          <div key={a.name} className="arch-row">
                            <span className="mono">{a.name}</span>
                            <span className="arch-size">{humanSize(a.sizeBytes)}</span>
                            <span className="arch-date">{shortDate(a.mtime)}</span>
                          </div>
                        ))}
                      </div>
                    )
                  })()}
                </div>
              )}

              <div className="foot">
                Last 200 lines per log, read on demand over SSH. Large logs are tailed, never fully downloaded.
              </div>
            </>
          )}
        </div>
      )}

      <style jsx>{`
        .lg-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .lg-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .lg-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .lg-meta { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #6b7280; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 13px; cursor: pointer; padding: 0; font-family: inherit; }
        .link-btn:hover { text-decoration: underline; }
        .lg-body { margin-top: 12px; }
        .dir-hdr { display: flex; align-items: center; gap: 6px; padding-bottom: 8px; margin-bottom: 4px; font-size: 12px; color: #6b7280; border-bottom: 1px solid #efeeec; }
        .dir-size { color: #9ca3af; font-variant-numeric: tabular-nums; }
        .muted { color: #9ca3af; font-size: 13px; }
        .muted.sm { padding: 2px 0; }
        .err { color: #c0362c; font-size: 13px; }
        .err.sm { font-size: 12px; }

        .ctrls { display: flex; flex-direction: column; gap: 6px; padding: 2px 0 12px; margin-bottom: 4px; border-bottom: 1px solid #f4f3f1; }
        .ctrl-row { display: flex; align-items: center; gap: 10px; font-size: 13px; color: #37352f; }
        .ctrl-label { font-weight: 500; color: #6b7280; min-width: 78px; }
        .ctrl-val { flex: 1 1 auto; min-width: 0; font-size: 12px; color: #9ca3af; font-variant-numeric: tabular-nums; }
        .ctrl-edit { flex: 1 1 auto; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .ctrl-edit .unit { font-size: 12px; color: #9ca3af; }
        .num { width: 56px; padding: 3px 6px; font-size: 12px; font-family: inherit; color: #37352f; border: 1px solid #e3e2df; border-radius: 5px; background: #fff; font-variant-numeric: tabular-nums; }
        .num:focus { outline: none; border-color: var(--app-accent, #4f46e5); }

        .rows { display: flex; flex-direction: column; }
        .row { display: flex; align-items: center; gap: 10px; padding: 5px 0; font-size: 13px; color: #37352f; border-bottom: 1px solid #f4f3f1; }
        .row:last-child { border-bottom: none; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; }
        .name { font-weight: 500; }
        .meta { flex: 1 1 auto; min-width: 0; font-size: 12px; color: #9ca3af; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .size { font-size: 12px; color: #9ca3af; font-variant-numeric: tabular-nums; white-space: nowrap; }

        .txt { background: none; border: none; padding: 0; font-size: 13px; cursor: pointer; color: #6b7280; white-space: nowrap; font-family: inherit; }
        .txt:hover:not(:disabled) { text-decoration: underline; }
        .txt:disabled { opacity: 0.45; cursor: not-allowed; }
        .txt.view { color: var(--app-accent, #4f46e5); }

        .tail-out { margin-top: 12px; }
        .tail-bar { display: flex; align-items: center; gap: 14px; margin-bottom: 8px; }
        .tail-title { font-size: 12px; color: #6b7280; }
        .tail-pre { margin: 0; padding: 10px 12px; background: #faf9f7; border: 1px solid #efeeec; border-radius: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.5; color: #37352f; overflow-x: auto; white-space: pre; max-height: 360px; overflow-y: auto; }

        .arch { margin-top: 10px; }
        .arch-title { font-size: 12px; font-weight: 600; color: #6b7280; margin-bottom: 4px; }
        .arch-row { display: flex; align-items: center; gap: 12px; padding: 3px 0; font-size: 12px; color: #6b7280; }
        .arch-row .mono { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .arch-size { color: #9ca3af; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .arch-date { color: #b5b3ae; white-space: nowrap; }

        .foot { margin-top: 16px; font-size: 13px; color: #9ca3af; line-height: 1.5; }
      `}</style>
    </div>
  )
}
