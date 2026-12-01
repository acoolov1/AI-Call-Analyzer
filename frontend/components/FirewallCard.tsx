'use client'

import { useState } from 'react'
import {
  Shield,
  ShieldCheck,
  Globe,
  Lock,
  Plus,
  X,
  Network,
  Info,
} from 'lucide-react'
import {
  useFirewallStatus,
  useFirewallWhitelist,
  useFirewallPort,
} from '@/hooks/use-firewall'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return (
    anyErr?.response?.data?.message ||
    anyErr?.response?.data?.error ||
    fallback
  )
}

export default function FirewallCard() {
  const { data: fw, isLoading, error } = useFirewallStatus()
  const whitelistMut = useFirewallWhitelist()
  const portMut = useFirewallPort()

  const [newIp, setNewIp] = useState('')
  const [newPort, setNewPort] = useState('')
  const [newProto, setNewProto] = useState<'tcp' | 'udp' | 'both'>('tcp')
  const [actionError, setActionError] = useState<string | null>(null)

  const busy = whitelistMut.isPending || portMut.isPending

  const addIp = async () => {
    setActionError(null)
    const ip = newIp.trim()
    if (!ip) return
    try {
      await whitelistMut.mutateAsync({ ip, action: 'add' })
      setNewIp('')
    } catch (e) {
      setActionError(errMessage(e, 'Failed to add IP to whitelist'))
    }
  }

  const removeIp = async (ip: string) => {
    setActionError(null)
    try {
      await whitelistMut.mutateAsync({ ip, action: 'remove' })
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

  return (
    <div className="fw-card">
      <div className="fw-header">
        <Shield size={20} />
        <h2 className="fw-title">Firewall</h2>
        {fw && (
          <span className={`fw-status ${fw.active ? 'on' : 'off'}`}>
            {fw.active ? <ShieldCheck size={13} /> : <X size={13} />}
            {fw.active ? 'Active' : 'Inactive'}
          </span>
        )}
        {fw?.defaults?.incoming && (
          <span className="fw-default">default incoming: {fw.defaults.incoming}</span>
        )}
      </div>

      <div className="fw-content">
        {isLoading ? (
          <div className="muted">Loading firewall status…</div>
        ) : error || !fw ? (
          <div className="err">Failed to load firewall status.</div>
        ) : (
          <>
            {actionError && (
              <div className="banner err-banner">
                <X size={14} />
                <span>{actionError}</span>
              </div>
            )}

            {/* IP whitelist */}
            <div className="section">
              <div className="section-title">
                <Globe size={15} />
                <span>IP Whitelist</span>
                <span className="note">full access from these IPs (all ports)</span>
              </div>

              <div className="add-row">
                <input
                  className="fw-input"
                  placeholder="e.g. 203.0.113.10 or 203.0.113.0/24"
                  value={newIp}
                  onChange={(e) => setNewIp(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addIp()}
                  disabled={busy}
                />
                <button className="btn primary" onClick={addIp} disabled={busy || !newIp.trim()}>
                  <Plus size={14} /> Whitelist IP
                </button>
              </div>

              <div className="list">
                {fw.whitelist.length === 0 ? (
                  <div className="muted sm">No whitelisted IPs.</div>
                ) : (
                  fw.whitelist.map((w) => (
                    <div key={w.ip} className="list-row">
                      <Globe size={14} className="row-icon" />
                      <span className="mono">{w.ip}</span>
                      {w.comment && <span className="row-note">{w.comment}</span>}
                      <button
                        className="btn ghost danger"
                        onClick={() => removeIp(w.ip)}
                        disabled={busy}
                        title="Remove whitelist"
                      >
                        <X size={14} /> Remove
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Open ports */}
            <div className="section">
              <div className="section-title">
                <Network size={15} />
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
                  <Plus size={14} /> Open Port
                </button>
              </div>

              <div className="list">
                {fw.ports.length === 0 ? (
                  <div className="muted sm">No ports open to the public.</div>
                ) : (
                  fw.ports.map((p) => (
                    <div key={`${p.port}/${p.proto}`} className="list-row">
                      <Network size={14} className="row-icon" />
                      <span className="mono">
                        {p.port}
                        <span className="proto">/{protoLabel(p.proto)}</span>
                      </span>
                      {p.comment && <span className="row-note">{p.comment}</span>}
                      {p.protected ? (
                        <span className="locked" title="Protected to prevent lockout">
                          <Lock size={12} /> protected
                        </span>
                      ) : (
                        <button
                          className="btn ghost danger"
                          onClick={() => closePort(p.port, p.proto)}
                          disabled={busy}
                          title="Close port"
                        >
                          <X size={14} /> Close
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Other rules (read-only) */}
            {fw.other.length > 0 && (
              <div className="section">
                <div className="section-title">
                  <Lock size={15} />
                  <span>Other rules</span>
                  <span className="note">read-only (incl. IP-restricted SSH)</span>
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

            {/* Reboot grace note */}
            <div className="banner info-banner">
              <Info size={14} />
              <span>
                Lockout recovery: after a server reboot, SSH (port 22) is temporarily open to
                any IP for {Math.round((fw.sshGraceSeconds || 120) / 60)} minutes, then
                automatically reverts to the IP-restricted rules above. Ports 22, 80 and 443
                cannot be closed from here.
              </span>
            </div>
          </>
        )}
      </div>

      <style jsx>{`
        .fw-card {
          grid-column: 1 / -1;
          background: #ffffff;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          overflow: hidden;
        }
        .fw-header {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 16px 20px;
          border-bottom: 1px solid #f1f1ef;
          background: #fafafa;
        }
        .fw-header :global(svg) {
          color: #6d5bd0;
        }
        .fw-title {
          font-size: 14px;
          font-weight: 600;
          color: #37352f;
          margin: 0;
        }
        .fw-status {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 11px;
          font-weight: 600;
          padding: 2px 8px;
          border-radius: 4px;
        }
        .fw-status.on {
          color: #15803d;
          background: #e8f5ec;
        }
        .fw-status.off {
          color: #b91c1c;
          background: #fdecec;
        }
        .fw-status :global(svg) {
          color: inherit;
        }
        .fw-default {
          margin-left: auto;
          font-size: 11px;
          color: #9b9a97;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .fw-content {
          padding: 20px;
        }
        .muted {
          color: #9b9a97;
          font-size: 13px;
        }
        .muted.sm {
          font-size: 12px;
          padding: 4px 0;
        }
        .err {
          color: #dc2626;
          font-size: 13px;
        }
        .banner {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          font-size: 12px;
          padding: 10px 12px;
          border-radius: 6px;
          margin-bottom: 16px;
        }
        .banner :global(svg) {
          flex-shrink: 0;
          margin-top: 1px;
        }
        .info-banner {
          background: #f3f1fb;
          color: #4b3fa3;
          margin-top: 20px;
          margin-bottom: 0;
        }
        .info-banner :global(svg) {
          color: #6d5bd0;
        }
        .err-banner {
          background: #fdecec;
          color: #b91c1c;
        }
        .section {
          margin-top: 24px;
          padding-top: 20px;
          border-top: 1px solid #f1f1ef;
        }
        .section:first-of-type {
          margin-top: 0;
          padding-top: 0;
          border-top: none;
        }
        .section-title {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 13px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 14px;
        }
        .section-title :global(svg) {
          color: #6d5bd0;
        }
        .note {
          margin-left: auto;
          font-size: 11px;
          font-weight: 400;
          color: #9b9a97;
          font-style: italic;
        }
        .add-row {
          display: flex;
          gap: 8px;
          margin-bottom: 14px;
        }
        .fw-input {
          flex: 1;
          height: 34px;
          padding: 0 10px;
          border: 1px solid #e3e3e0;
          border-radius: 5px;
          font-size: 13px;
          color: #37352f;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          outline: none;
        }
        .fw-input.port {
          flex: 0 0 150px;
        }
        .fw-input:focus,
        .fw-select:focus {
          border-color: #6d5bd0;
        }
        .fw-select {
          height: 34px;
          padding: 0 8px;
          border: 1px solid #e3e3e0;
          border-radius: 5px;
          font-size: 13px;
          color: #37352f;
          background: #fff;
          outline: none;
        }
        .btn {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 34px;
          padding: 0 12px;
          border-radius: 5px;
          font-size: 13px;
          font-weight: 500;
          border: 1px solid transparent;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .btn.primary {
          background: var(--app-accent, #6d5bd0);
          color: #fff;
        }
        .btn.ghost {
          background: transparent;
          border-color: #e3e3e0;
          color: #6b6a66;
          height: 28px;
          padding: 0 10px;
          font-size: 12px;
        }
        .btn.ghost.danger {
          color: #b91c1c;
          border-color: #f0d4d4;
        }
        .btn.ghost.danger:hover:not(:disabled) {
          background: #fdecec;
        }
        .list {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .list-row {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 7px 10px;
          border-radius: 5px;
          font-size: 13px;
          background: #fcfcfb;
          border: 1px solid #f1f1ef;
        }
        .list-row.readonly {
          background: transparent;
          border-color: transparent;
          padding: 4px 10px;
        }
        .row-icon {
          color: #9b9a97;
          flex-shrink: 0;
        }
        .mono {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          color: #37352f;
        }
        .mono.dim {
          color: #9b9a97;
        }
        .proto {
          color: #9b9a97;
          font-size: 11px;
        }
        .row-note {
          font-size: 11px;
          color: #9b9a97;
          font-style: italic;
        }
        .list-row .btn,
        .list-row .locked {
          margin-left: auto;
        }
        .list-row.readonly .pill {
          margin-left: auto;
        }
        .locked {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 11px;
          font-weight: 600;
          color: #92400e;
          background: #fef3c7;
          padding: 2px 8px;
          border-radius: 4px;
        }
        .locked :global(svg) {
          color: inherit;
        }
        .pill {
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.3px;
          color: #6b6a66;
          background: #f1f1ef;
          padding: 2px 6px;
          border-radius: 3px;
        }
      `}</style>
    </div>
  )
}
