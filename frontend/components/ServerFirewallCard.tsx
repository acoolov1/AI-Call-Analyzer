'use client'

import { useState } from 'react'
import { Shield, Globe, Network, Lock, Plus, X, Info } from 'lucide-react'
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

/**
 * Per-server Firewall section (nested in the server card, under TLS). Reads/edits the box's
 * ufw rules over SSH. Collapsed by default and only queries the box when expanded, so opening
 * the Servers page doesn't SSH into every box.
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
        setActionError('Port must be a number between 1 and 65535')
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
      setActionError(errMessage(e, 'Failed to add IP to whitelist'))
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
      setActionError('Port must be a number between 1 and 65535')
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
    w.allPorts ? 'all ports' : `port ${w.port}${w.proto && w.proto !== 'both' ? `/${w.proto}` : ''}`

  return (
    <div className="fw-sec">
      <div className="fw-head">
        <span className="fw-title">
          <Shield size={14} /> Firewall (ufw)
        </span>
        {open && fw && (
          <span className={`fw-status ${fw.active ? 'ok' : 'off'}`}>
            {fw.active ? 'Active' : 'Inactive'}
            {fw.defaults?.incoming ? ` · default ${fw.defaults.incoming} incoming` : ''}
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
              {actionError && (
                <div className="banner err-banner">
                  <X size={14} />
                  <span>{actionError}</span>
                </div>
              )}

              {/* IP whitelist */}
              <div className="block">
                <div className="block-title">
                  <Globe size={14} />
                  <span>IP Whitelist</span>
                  <span className="note">allow a specific IP — all ports or one port</span>
                </div>
                <div className="add-grid">
                  <div className="add-row">
                    <input
                      className="fw-input"
                      placeholder="IP or CIDR, e.g. 203.0.113.10 or 203.0.113.0/24"
                      value={newIp}
                      onChange={(e) => setNewIp(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addIp()}
                      disabled={busy}
                    />
                    <select
                      className="fw-select"
                      value={wlScope}
                      onChange={(e) => setWlScope(e.target.value as 'all' | 'port')}
                      disabled={busy}
                    >
                      <option value="all">All ports</option>
                      <option value="port">Specific port</option>
                    </select>
                    {wlScope === 'port' && (
                      <>
                        <input
                          className="fw-input port"
                          placeholder="port"
                          value={wlPort}
                          inputMode="numeric"
                          onChange={(e) => setWlPort(e.target.value.replace(/[^0-9]/g, ''))}
                          disabled={busy}
                        />
                        <select
                          className="fw-select"
                          value={wlProto}
                          onChange={(e) => setWlProto(e.target.value as 'tcp' | 'udp' | 'both')}
                          disabled={busy}
                        >
                          <option value="tcp">TCP</option>
                          <option value="udp">UDP</option>
                          <option value="both">TCP+UDP</option>
                        </select>
                      </>
                    )}
                  </div>
                  <div className="add-row">
                    <input
                      className="fw-input"
                      placeholder="Description / note (optional)"
                      value={wlDesc}
                      maxLength={120}
                      onChange={(e) => setWlDesc(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addIp()}
                      disabled={busy}
                    />
                    <button className="btn primary" onClick={addIp} disabled={busy || !newIp.trim()}>
                      <Plus size={13} /> Whitelist
                    </button>
                  </div>
                </div>
                <div className="list">
                  {fw.whitelist.length === 0 ? (
                    <div className="muted sm">No whitelisted IPs.</div>
                  ) : (
                    fw.whitelist.map((w) => (
                      <div key={`${w.ip}|${w.allPorts ? 'all' : `${w.port}/${w.proto}`}`} className="list-row">
                        <Globe size={13} className="row-icon" />
                        <span className="mono">{w.ip}</span>
                        <span className="scope-pill">{wlScopeLabel(w)}</span>
                        {w.comment && <span className="row-note">{w.comment}</span>}
                        {w.protected ? (
                          <span className="locked" title="wisecall control plane — protected">
                            <Lock size={11} /> protected
                          </span>
                        ) : (
                          <button
                            className="btn ghost danger"
                            onClick={() => {
                              setConfirmText('')
                              setRemoveTarget(w)
                            }}
                            disabled={busy}
                          >
                            <X size={13} /> Remove
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Open ports */}
              <div className="block">
                <div className="block-title">
                  <Network size={14} />
                  <span>Open Ports</span>
                  <span className="note">reachable from anywhere</span>
                </div>
                <div className="add-row">
                  <input
                    className="fw-input port"
                    placeholder="port (e.g. 8080)"
                    value={newPort}
                    inputMode="numeric"
                    onChange={(e) => setNewPort(e.target.value.replace(/[^0-9]/g, ''))}
                    onKeyDown={(e) => e.key === 'Enter' && openPort()}
                    disabled={busy}
                  />
                  <select
                    className="fw-select"
                    value={newProto}
                    onChange={(e) => setNewProto(e.target.value as 'tcp' | 'udp' | 'both')}
                    disabled={busy}
                  >
                    <option value="tcp">TCP</option>
                    <option value="udp">UDP</option>
                    <option value="both">TCP+UDP</option>
                  </select>
                  <button className="btn primary" onClick={openPort} disabled={busy || !newPort}>
                    <Plus size={13} /> Open Port
                  </button>
                </div>
                <div className="list">
                  {fw.ports.length === 0 ? (
                    <div className="muted sm">No ports open to the public.</div>
                  ) : (
                    fw.ports.map((p) => (
                      <div key={`${p.port}/${p.proto}`} className="list-row">
                        <Network size={13} className="row-icon" />
                        <span className="mono">
                          {p.port}
                          <span className="proto">/{protoLabel(p.proto)}</span>
                        </span>
                        {p.comment && <span className="row-note">{p.comment}</span>}
                        {p.protected ? (
                          <span className="locked" title="control-plane port — protected">
                            <Lock size={11} /> protected
                          </span>
                        ) : (
                          <button
                            className="btn ghost danger"
                            onClick={() => closePort(p.port, p.proto)}
                            disabled={busy}
                          >
                            <X size={13} /> Close
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Other rules (read-only) */}
              {fw.other.length > 0 && (
                <div className="block">
                  <div className="block-title">
                    <Lock size={14} />
                    <span>Other rules</span>
                    <span className="note">read-only (port ranges, app profiles)</span>
                  </div>
                  <div className="list">
                    {fw.other.map((r, i) => (
                      <div key={i} className="list-row readonly">
                        <span className="mono">{r.to}</span>
                        <span className="pill">{r.action} {r.direction}</span>
                        <span className="mono dim">from {r.from}</span>
                        {r.comment && <span className="row-note">{r.comment}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="banner info-banner">
                <Info size={13} />
                <span>
                  Changes apply to this box&apos;s ufw over SSH. The wisecall control-plane IP
                  {fw.wisecallIp ? ` (${fw.wisecallIp})` : ''} and control ports (SSH 22, AMI 5038,
                  ARI 8088) are protected so you can&apos;t lock wisecall out of the box.
                </span>
              </div>
            </>
          )}
        </div>
      )}

      {removeTarget && (
        <div className="fw-modal-overlay" onClick={() => setRemoveTarget(null)}>
          <div className="fw-modal" onClick={(e) => e.stopPropagation()}>
            <div className="fw-modal-title">Remove whitelist rule</div>
            <p className="fw-modal-body">
              This removes firewall access for <strong>{removeTarget.ip}</strong> ({wlScopeLabel(removeTarget)})
              on <strong>{server.name}</strong>. Type <strong>proceed</strong> to confirm.
            </p>
            <input
              className="fw-input"
              value={confirmText}
              placeholder="proceed"
              autoFocus
              onChange={(e) => setConfirmText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && confirmText.trim() === 'proceed' && confirmRemoveIp()}
            />
            <div className="fw-modal-actions">
              <button className="btn ghost" onClick={() => setRemoveTarget(null)} disabled={busy}>
                Cancel
              </button>
              <button
                className="btn danger-solid"
                onClick={confirmRemoveIp}
                disabled={busy || confirmText.trim() !== 'proceed'}
              >
                {busy ? 'Removing…' : 'Remove rule'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .fw-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .fw-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .fw-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .fw-title :global(svg) { color: var(--app-accent, #4f46e5); }
        .fw-status { font-size: 12px; }
        .fw-status.ok { color: #15803d; }
        .fw-status.off { color: #b91c1c; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 12px; cursor: pointer; padding: 0; }
        .link-btn:hover { text-decoration: underline; }
        .fw-body { margin-top: 12px; display: flex; flex-direction: column; gap: 4px; max-width: 760px; }
        .muted { color: #9b9a97; font-size: 13px; }
        .muted.sm { font-size: 12px; padding: 4px 0; }
        .err { color: #b91c1c; font-size: 13px; }
        .banner { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; padding: 9px 11px; border-radius: 6px; }
        .banner :global(svg) { flex-shrink: 0; margin-top: 1px; }
        .err-banner { background: #fdecec; color: #b91c1c; margin-bottom: 8px; }
        .info-banner { background: #f6f5fb; color: #4b3fa3; margin-top: 10px; }
        .info-banner :global(svg) { color: var(--app-accent, #4f46e5); }
        .block { margin-top: 14px; }
        .block:first-child { margin-top: 0; }
        .block-title { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 10px; }
        .block-title :global(svg) { color: var(--app-accent, #4f46e5); }
        .note { margin-left: auto; font-size: 11px; font-weight: 400; color: #9b9a97; font-style: italic; }
        .add-grid { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
        .add-row { display: flex; gap: 8px; margin-bottom: 10px; }
        .add-grid .add-row { margin-bottom: 0; }
        .fw-input { flex: 1; height: 32px; padding: 0 10px; border: 1px solid #e1e0dd; border-radius: 5px; font-size: 13px; color: #37352f; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; outline: none; }
        .fw-input.port { flex: 0 0 130px; }
        .fw-input:focus, .fw-select:focus { border-color: #a1a09c; box-shadow: 0 0 0 1px #d6d5d2; }
        .fw-select { height: 32px; padding: 0 8px; border: 1px solid #e1e0dd; border-radius: 5px; font-size: 13px; color: #37352f; background: #fff; outline: none; }
        .btn { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 12px; border-radius: 5px; font-size: 13px; font-weight: 500; border: 1px solid transparent; cursor: pointer; white-space: nowrap; }
        .btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .btn.primary { background: var(--app-accent, #4f46e5); color: #fff; }
        .btn.ghost { background: transparent; border-color: #d7d5d1; color: #6b6a66; height: 26px; padding: 0 10px; font-size: 12px; }
        .btn.ghost.danger { color: #b91c1c; border-color: #f0d4d4; }
        .btn.ghost.danger:hover:not(:disabled) { background: #fdecec; }
        .btn.danger-solid { background: #b91c1c; color: #fff; }
        .btn.danger-solid:hover:not(:disabled) { background: #a11818; }
        .list { display: flex; flex-direction: column; gap: 4px; }
        .list-row { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 5px; font-size: 13px; background: #fcfcfb; border: 1px solid #f1f1ef; }
        .list-row.readonly { background: transparent; border-color: transparent; padding: 3px 10px; }
        .row-icon { color: #9b9a97; flex-shrink: 0; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; }
        .mono.dim { color: #9b9a97; }
        .proto { color: #9b9a97; font-size: 11px; }
        .row-note { font-size: 11px; color: #9b9a97; font-style: italic; }
        .list-row .btn, .list-row .locked { margin-left: auto; }
        .list-row.readonly .pill { margin-left: auto; }
        .scope-pill { font-size: 11px; font-weight: 600; color: #4b3fa3; background: #f3f1fb; padding: 2px 8px; border-radius: 4px; }
        .locked { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; color: #92400e; background: #fef3c7; padding: 2px 8px; border-radius: 4px; }
        .locked :global(svg) { color: inherit; }
        .pill { font-size: 10px; font-weight: 700; letter-spacing: 0.3px; color: #6b6a66; background: #f1f1ef; padding: 2px 6px; border-radius: 3px; }
        .fw-modal-overlay { position: fixed; inset: 0; background: rgba(15, 15, 15, 0.45); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: 20px; }
        .fw-modal { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; padding: 22px; width: 100%; max-width: 440px; box-shadow: 0 10px 40px rgba(15, 15, 15, 0.18); }
        .fw-modal-title { font-size: 15px; font-weight: 600; color: #37352f; margin-bottom: 10px; }
        .fw-modal-body { font-size: 13px; line-height: 1.5; color: #6b6a66; margin: 0 0 14px; }
        .fw-modal .fw-input { width: 100%; box-sizing: border-box; }
        .fw-modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; }
      `}</style>
    </div>
  )
}
