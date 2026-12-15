'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AsteriskServer } from '@wisecall/types'
import StatusDot from '@/components/ui/StatusDot'
import { useServerResources, useServerProcesses } from '@/hooks/use-asterisk-server-resources'
import { useServerSectionStatus } from '@/hooks/use-asterisk-section-status'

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

function formatUptime(s: number | null): string {
  if (s == null) return '—'
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

const load = (n: number | null) => (n == null ? '—' : n.toFixed(2))
const pct = (n: number | null) => (n == null ? '' : `${n}%`)

/**
 * Per-server Resources section (first section in the server card, above TLS). Read-only OS
 * snapshot — CPU usage, load, memory, disk, uptime — from one SSH call, with a Processes button
 * that lists the top CPU/memory consumers on demand. Mirrors the compact Firewall/Logs styling.
 * Collapsed by default; only queries the box when expanded.
 */
export default function ServerResourcesCard({ server }: { server: AsteriskServer }) {
  const [open, setOpen] = useState(false)
  const [showProcs, setShowProcs] = useState(false)
  const queryClient = useQueryClient()
  const { data: section } = useServerSectionStatus(server.id)
  const { data, isLoading, error, refetch, isFetching } = useServerResources(server.id, { enabled: open })
  const { data: procs, isFetching: procsFetching, error: procsError } = useServerProcesses(server.id, {
    enabled: open && showProcs,
  })

  const resources = section?.resources
  const dotTitle = !resources || resources.state === 'off'
    ? 'Resources not read from the box'
    : resources.warnings.length ? resources.warnings.join(' · ') : 'Load, memory and disk are within limits'

  const refresh = () => {
    refetch()
    queryClient.invalidateQueries({ queryKey: ['asterisk-server-section-status', server.id] })
  }

  const mem = data?.mem
  const swap = data?.swap
  const disk = data?.disk

  return (
    <div className="rs-sec">
      <div className="rs-head">
        <StatusDot state={resources?.state ?? 'off'} title={dotTitle} />
        <span className="rs-title">Resources</span>
        {open && data && (
          <span className="rs-meta">
            CPU {pct(data.cpuPct) || '—'} · {humanSize(mem?.available ?? null)} free
          </span>
        )}
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div className="rs-body">
          {isLoading ? (
            <div className="muted">Reading resources over SSH…</div>
          ) : error ? (
            <div className="err">{errMessage(error, 'Failed to read resources from the box.')}</div>
          ) : data ? (
            <>
              <div className="rows">
                <div className="row">
                  <span className="label">CPU</span>
                  <span className="val">
                    {pct(data.cpuPct) || '—'}
                    {data.cores != null ? ` · ${data.cores} cores` : ''}
                  </span>
                </div>
                <div className="row">
                  <span className="label">Load average</span>
                  <span className="val">
                    {load(data.loadavg?.[0])} · {load(data.loadavg?.[1])} · {load(data.loadavg?.[2])}
                    <span className="hint">1, 5, 15 min</span>
                  </span>
                </div>
                <div className="row">
                  <span className="label">Memory</span>
                  <span className="val">
                    {humanSize(mem?.used ?? null)} / {humanSize(mem?.total ?? null)} used · {humanSize(mem?.available ?? null)} free
                    {swap?.total ? ` · swap ${humanSize(swap.used ?? 0)} / ${humanSize(swap.total)}` : ''}
                  </span>
                </div>
                <div className="row">
                  <span className="label">Disk ({disk?.mount || '/'})</span>
                  <span className="val">
                    {humanSize(disk?.used ?? null)} / {humanSize(disk?.total ?? null)} used · {humanSize(disk?.available ?? null)} free
                    {disk?.usePct != null ? ` · ${pct(disk.usePct)}` : ''}
                  </span>
                </div>
                <div className="row">
                  <span className="label">Uptime</span>
                  <span className="val">{formatUptime(data.uptimeSeconds)}</span>
                </div>
                {data.cpuModel && (
                  <div className="row">
                    <span className="label">Processor</span>
                    <span className="val">{data.cpuModel}</span>
                  </div>
                )}
              </div>

              <div className="procs-bar">
                <button className="txt view" onClick={() => setShowProcs((v) => !v)}>
                  {showProcs ? 'Hide processes' : 'Top processes'}
                </button>
                <button className="txt" onClick={refresh} disabled={isFetching}>
                  {isFetching ? 'refreshing…' : 'refresh'}
                </button>
              </div>

              {showProcs && (
                <div className="procs">
                  {procsFetching && !procs ? (
                    <div className="muted">Reading processes over SSH…</div>
                  ) : procsError ? (
                    <div className="err">{errMessage(procsError, 'Failed to read processes.')}</div>
                  ) : (
                    <div className="proc-cols">
                      <div className="proc-col">
                        <div className="proc-title">By CPU</div>
                        {(procs?.byCpu || []).map((p) => (
                          <div key={`c${p.pid}`} className="proc-row">
                            <span className="mono pname">{p.command}</span>
                            <span className="pid">{p.pid}</span>
                            <span className="pval">{p.cpu != null ? `${p.cpu}%` : '—'}</span>
                          </div>
                        ))}
                      </div>
                      <div className="proc-col">
                        <div className="proc-title">By memory</div>
                        {(procs?.byMem || []).map((p) => (
                          <div key={`m${p.pid}`} className="proc-row">
                            <span className="mono pname">{p.command}</span>
                            <span className="pid">{p.pid}</span>
                            <span className="pval">{p.mem != null ? `${p.mem}%` : '—'}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="foot">Top consumers, read on demand over SSH. %CPU is the average since each process started.</div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      <style jsx>{`
        .rs-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .rs-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .rs-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .rs-meta { font-size: 13px; color: #6b7280; font-variant-numeric: tabular-nums; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 13px; cursor: pointer; padding: 0; font-family: inherit; }
        .link-btn:hover { text-decoration: underline; }
        .rs-body { margin-top: 12px; }
        .muted { color: #9ca3af; font-size: 13px; }
        .err { color: #c0362c; font-size: 13px; }

        .rows { display: flex; flex-direction: column; }
        .row { display: flex; align-items: baseline; gap: 10px; padding: 5px 0; font-size: 13px; color: #37352f; border-bottom: 1px solid #f4f3f1; }
        .row:last-child { border-bottom: none; }
        .label { font-weight: 500; color: #6b7280; min-width: 92px; }
        .val { flex: 1 1 auto; min-width: 0; font-variant-numeric: tabular-nums; }
        .hint { margin-left: 8px; color: #9ca3af; }

        .procs-bar { display: flex; align-items: center; gap: 14px; margin-top: 12px; }
        .txt { background: none; border: none; padding: 0; font-size: 13px; cursor: pointer; color: #6b7280; white-space: nowrap; font-family: inherit; }
        .txt:hover:not(:disabled) { text-decoration: underline; }
        .txt:disabled { opacity: 0.45; cursor: not-allowed; }
        .txt.view { color: var(--app-accent, #4f46e5); }

        .procs { margin-top: 10px; }
        .proc-cols { display: flex; gap: 24px; flex-wrap: wrap; }
        .proc-col { flex: 1 1 220px; min-width: 0; }
        .proc-title { font-size: 12px; font-weight: 600; color: #6b7280; margin-bottom: 4px; }
        .proc-row { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 12px; color: #37352f; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
        .pname { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pid { color: #b5b3ae; font-variant-numeric: tabular-nums; }
        .pval { color: #9ca3af; font-variant-numeric: tabular-nums; white-space: nowrap; min-width: 42px; text-align: right; }

        .foot { margin-top: 12px; font-size: 13px; color: #9ca3af; line-height: 1.5; }
      `}</style>
    </div>
  )
}
