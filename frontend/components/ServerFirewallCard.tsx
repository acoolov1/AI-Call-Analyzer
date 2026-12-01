'use client'

import { useState } from 'react'
import type { AsteriskServer } from '@/lib/asterisk'
import {
  useServerFirewall,
  useServerFirewallWhitelist,
  useServerFirewallPort,
  type BoxFirewallWhitelistEntry,
} from '@/hooks/use-asterisk-firewall'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

const Dot = ({ kind }: { kind: 'ok' | 'warn' | 'mute' }) => <span className={`dot ${kind}`} />

/**
 * Per-server Firewall section (nested in the server card, under TLS). Reads/edits the box's
 * ufw rules over SSH. Minimal two-column layout (whitelist | open ports) to match the compact
 * top-of-card styling. Collapsed by default; only queries the box when expanded.
 */
export default function ServerFirewallCard({ server }: { server: AsteriskServer }) {
  const [open, setOpen] = useState(false)
  const { data: fw, isLoading, error } = useServerFirewall(server.id, { enabled: open })
  const whitelistMut = useServerFirewallWhitelist(server.id)
  const portMut = useServerFirewallPort(server.id)

  const [newIp, setNewIp] = useState('')
  const [wlScope, setWlScope] = useState<'all' | 'port'>('all')
  const [wlPort, setWlPort] = useState('')
  const [wlProto, setWlProto] = useState<'tcp' | 'udp' | 'both'>('tcp')
  const [wlDesc, setWlDesc] = useState('')
  const [newPort, setNewPort] = useState('')
  const [newProto, setNewProto] = useState<'tcp' | 'udp' | 'both'>('tcp')
  const [actionError, setActionError] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<BoxFirewallWhitelistEntry | null>(null)
  const [confirmText, setConfirmText] = useState('')

  const busy = whitelistMut.isPending || portMut.isPending

  const addIp = async () => {
    setActionError(null)
    const ip = newIp.trim()
    if (!ip) return
    if (wlScope === 'port') {
      const p = Number(wlPort)
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        setActionError('Port must be 1-65535')
        return
      }
    }
    try {
      await whitelistMut.mutateAsync(
        wlScope === 'port'
          ? { ip, action: 'add', scope: 'port', port: Number(wlPort), proto: wlProto, description: wlDesc.trim() }
          : { ip, action: 'add', scope: 'all', description: wlDesc.trim() },
      )
      setNewIp('')
      setWlPort('')
      setWlDesc('')
    } catch (e) {
      setActionError(errMessage(e, 'Failed to add IP'))
    }
  }

  const confirmRemoveIp = async () => {
    if (!removeTarget) return
    setActionError(null)
    const w = removeTarget
    try {
      await whitelistMut.mutateAsync(
        w.allPorts
          ? { ip: w.ip, action: 'remove', scope: 'all' }
          : { ip: w.ip, action: 'remove', scope: 'port', port: w.port ?? undefined, proto: w.proto ?? undefined },
      )
      setRemoveTarget(null)
      setConfirmText('')
    } catch (e) {
      setActionError(errMessage(e, 'Failed to remove IP'))
    }
  }

  const openPort = async () => {
    setActionError(null)
    const port = Number(newPort)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setActionError('Port must be 1-65535')
      return
    }
    try {
      await portMut.mutateAsync({ port, proto: newProto, action: 'open' })
      setNewPort('')
    } catch (e) {
      setActionError(errMessage(e, 'Failed to open port'))
    }
  }

  const closePort = async (port: number, proto: 'tcp' | 'udp' | 'both') => {
    setActionError(null)
    try {
      await portMut.mutateAsync({ port, proto, action: 'close' })
    } catch (e) {
      setActionError(errMessage(e, 'Failed to close port'))
    }
  }

  const protoLabel = (p: string) => (p === 'both' ? 'tcp+udp' : p)
  const wlScopeLabel = (w: BoxFirewallWhitelistEntry) =>
    w.allPorts ? 'all' : `:${w.port}${w.proto && w.proto !== 'both' ? `/${w.proto}` : ''}`

  return (
    <div className="fw-sec">
      <div className="fw-head">
        <span className="fw-title">Firewall (ufw)</span>
        {open && fw && (
          <span className="fw-meta">
            <Dot kind={fw.active ? 'ok' : 'warn'} />
            {fw.active ? 'active' : 'inactive'}
            {fw.defaults?.incoming ? ` · default ${fw.defaults.incoming} in` : ''}
          </span>
        )}
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Manage'}
        </button>
      </div>

      {open && (
        <div className="fw-body">
          {isLoading ? (
            <div className="muted">Connecting to box over SSH…</div>
          ) : error || !fw ? (
            <div className="err">{errMessage(error, 'Failed to read firewall status from the box.')}</div>
          ) : (
            <>
              {actionError && <div className="err-line">{actionError}</div>}

              <div className="fw-cols">
                {/* Whitelist */}
                <div className="fw-col">
                  <div className="col-head">IP Whitelist</div>
                  <div className="rows">
                    {fw.whitelist.length === 0 ? (
                      <div className="muted sm">None</div>
                    ) : (
                      fw.whitelist.map((w) => (
                        <div key={`${w.ip}|${w.allPorts ? 'all' : `${w.port}/${w.proto}`}`} className="row">
                          <Dot kind="ok" />
                          <span className="mono">{w.ip}</span>
                          <span className="scope">{wlScopeLabel(w)}</span>
                          {w.comment && <span className="note" title={w.comment}>{w.comment}</span>}
                          {w.protected ? (
                            <span className="lock">locked</span>
                          ) : (
                            <button
                              className="txt danger"
                              onClick={() => { setConfirmText(''); setRemoveTarget(w) }}
                              disabled={busy}
                            >
                              remove
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="add">
                    <input
                      className="in"
                      placeholder="IP or CIDR"
                      value={newIp}
                      onChange={(e) => setNewIp(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addIp()}
                      disabled={busy}
                    />
                    <div className="add-line">
                      <select className="in sel" value={wlScope} onChange={(e) => setWlScope(e.target.value as 'all' | 'port')} disabled={busy}>
                        <option value="all">all ports</option>
                        <option value="port">one port</option>
                      </select>
                      {wlScope === 'port' && (
                        <>
                          <input
                            className="in port"
                            placeholder="port"
                            value={wlPort}
                            inputMode="numeric"
                            onChange={(e) => setWlPort(e.target.value.replace(/[^0-9]/g, ''))}
                            disabled={busy}
                          />
                          <select className="in sel" value={wlProto} onChange={(e) => setWlProto(e.target.value as 'tcp' | 'udp' | 'both')} disabled={busy}>
                            <option value="tcp">tcp</option>
                            <option value="udp">udp</option>
                            <option value="both">both</option>
                          </select>
                        </>
                      )}
                    </div>
                    <input
                      className="in"
                      placeholder="note (optional)"
                      value={wlDesc}
                      maxLength={120}
                      onChange={(e) => setWlDesc(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addIp()}
                      disabled={busy}
                    />
                    <button className="txt add" onClick={addIp} disabled={busy || !newIp.trim()}>+ add IP</button>
                  </div>
                </div>

                {/* Open ports */}
                <div className="fw-col">
                  <div className="col-head">Open Ports <span className="col-note">from anywhere</span></div>
                  <div className="rows">
                    {fw.ports.length === 0 ? (
                      <div className="muted sm">None</div>
                    ) : (
                      fw.ports.map((p) => (
                        <div key={`${p.port}/${p.proto}`} className="row">
                          <Dot kind="ok" />
                          <span className="mono">{p.port}<span className="proto">/{protoLabel(p.proto)}</span></span>
                          {p.comment && <span className="note" title={p.comment}>{p.comment}</span>}
                          {p.protected ? (
                            <span className="lock">locked</span>
                          ) : (
                            <button className="txt danger" onClick={() => closePort(p.port, p.proto)} disabled={busy}>close</button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="add">
                    <div className="add-line">
                      <input
                        className="in port"
                        placeholder="port"
                        value={newPort}
                        inputMode="numeric"
                        onChange={(e) => setNewPort(e.target.value.replace(/[^0-9]/g, ''))}
                        onKeyDown={(e) => e.key === 'Enter' && openPort()}
                        disabled={busy}
                      />
                      <select className="in sel" value={newProto} onChange={(e) => setNewProto(e.target.value as 'tcp' | 'udp' | 'both')} disabled={busy}>
                        <option value="tcp">tcp</option>
                        <option value="udp">udp</option>
                        <option value="both">both</option>
                      </select>
                      <button className="txt add" onClick={openPort} disabled={busy || !newPort}>+ open port</button>
                    </div>
                  </div>

                  {fw.other.length > 0 && (
                    <>
                      <div className="col-head mt">Other <span className="col-note">read-only</span></div>
                      <div className="rows">
                        {fw.other.map((r, i) => (
                          <div key={i} className="row">
                            <Dot kind="mute" />
                            <span className="mono">{r.to}</span>
                            <span className="mono dim">from {r.from}</span>
                            {r.comment && <span className="note" title={r.comment}>{r.comment}</span>}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="foot">
                Changes apply to this box&apos;s ufw over SSH. Control IP
                {fw.wisecallIp ? ` ${fw.wisecallIp}` : ''} and ports 22/5038/8088 are locked.
              </div>
            </>
          )}
        </div>
      )}

      {removeTarget && (
        <div className="modal-overlay" onClick={() => setRemoveTarget(null)}>
          <div className="modal modal-narrow" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">Delete whitelist rule</div>
            <p className="modal-body">
              Remove firewall access for <strong>{removeTarget.ip}</strong> ({removeTarget.allPorts ? 'all ports' : `port ${removeTarget.port}`}) on <strong>{server.name}</strong>. This cannot be undone.
            </p>
            <label className="modal-field">
              <span>Type proceed to confirm</span>
              <input
                value={confirmText}
                placeholder="proceed"
                autoFocus
                onChange={(e) => setConfirmText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && confirmText.trim() === 'proceed' && confirmRemoveIp()}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="ghost-btn" onClick={() => setRemoveTarget(null)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="delete-btn" onClick={confirmRemoveIp} disabled={busy || confirmText.trim() !== 'proceed'}>
                {busy ? 'Removing…' : 'Delete rule'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        /* ---- Firewall section: unified with the top-of-card styling ---- */
        .fw-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .fw-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .fw-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .fw-meta { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #6b7280; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 13px; cursor: pointer; padding: 0; font-family: inherit; }
        .link-btn:hover { text-decoration: underline; }
        .fw-body { margin-top: 12px; }
        .muted { color: #9ca3af; font-size: 13px; }
        .muted.sm { font-size: 13px; padding: 2px 0; }
        .err { color: #c0362c; font-size: 13px; }
        .err-line { color: #c0362c; font-size: 13px; margin-bottom: 10px; }

        .dot { width: 8px; height: 8px; border-radius: 9999px; display: inline-block; flex-shrink: 0; }
        .dot.ok { background: #16a34a; }
        .dot.warn { background: #dc2626; }
        .dot.mute { background: #c4c3bf; }

        .fw-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px; }
        @media (max-width: 720px) { .fw-cols { grid-template-columns: 1fr; gap: 20px; } }

        .col-head { font-size: 11px; font-weight: 600; letter-spacing: 0.4px; text-transform: uppercase; color: #787774; margin-bottom: 10px; }
        .col-head.mt { margin-top: 18px; }
        .col-note { font-weight: 400; text-transform: none; letter-spacing: 0; color: #9ca3af; margin-left: 6px; }

        .rows { display: flex; flex-direction: column; }
        .row { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 13px; color: #37352f; border-bottom: 1px solid #f4f3f1; }
        .row:last-child { border-bottom: none; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; }
        .mono.dim { color: #9ca3af; }
        .proto { color: #9ca3af; }
        .scope { font-size: 13px; color: #9ca3af; }
        .note { font-size: 13px; color: #9ca3af; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 130px; }
        .lock { margin-left: auto; font-size: 13px; color: #9ca3af; }

        .row .txt { margin-left: auto; }
        .txt { background: none; border: none; padding: 0; font-size: 13px; cursor: pointer; color: #6b7280; white-space: nowrap; font-family: inherit; }
        .txt:hover:not(:disabled) { text-decoration: underline; }
        .txt:disabled { opacity: 0.45; cursor: not-allowed; }
        .txt.danger:hover:not(:disabled) { color: #c0362c; }
        .txt.add { align-self: flex-start; margin-top: 4px; color: var(--app-accent, #4f46e5); }

        .add { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
        .add-line { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .in { height: 32px; padding: 0 10px; border: 1px solid #e9e9e7; border-radius: 6px; font-size: 13px; color: #37352f; outline: none; width: 100%; box-sizing: border-box; font-family: inherit; }
        .in:focus { border-color: var(--app-accent, #4f46e5); box-shadow: 0 0 0 2px var(--app-accent-ring, rgba(79,70,229,0.15)); }
        .in.sel { width: auto; background: #fff; }
        .in.port { width: 84px; }

        .foot { margin-top: 16px; font-size: 13px; color: #9ca3af; line-height: 1.5; }

        /* ---- Standard wisecall dialog ---- */
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 640px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal.modal-narrow { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { margin: 0 0 16px; color: #37352f; font-size: 14px; line-height: 1.6; padding: 0 6px; }
        .modal-field { display: block; margin-bottom: 16px; padding: 0 6px; }
        .modal-field span { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .modal-field input { width: 100%; border: 1px solid #e9e9e7; border-radius: 6px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .modal-field input:focus { outline: none; border-color: var(--app-accent, #4f46e5); box-shadow: 0 0 0 2px var(--app-accent-ring, rgba(79,70,229,0.15)); }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .delete-btn { padding: 8px 16px; border: 1px solid #f0b8b4; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #c0362c; font-family: inherit; }
        .delete-btn:hover:not(:disabled) { background: #fce8e6; }
        .delete-btn:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </div>
  )
}
