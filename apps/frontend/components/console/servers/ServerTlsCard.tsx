'use client'

import { useState } from 'react'
import type { AsteriskServer, AsteriskDnsVerifyResult } from '@wisecall/types'
import StatusDot from '@/components/ui/StatusDot'
import { useVerifyServerDns, useIssueServerCert } from '@/hooks/use-asterisk-servers'
import { Check, Copy } from 'lucide-react'

function slugifyName(name: string): string {
  return (name || 'node')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'node'
}

/** Small click-to-copy chip used in the DNS record hint. */
function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="copy-chip"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1200) } catch { /* noop */ }
      }}
      title="Copy"
    >
      <code>{value}</code>
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  )
}

/**
 * Per-server TLS card — a collapsible section that matches the Firewall and Trunks
 * sections of the server card. Shows cert status, and (when expanded) the exact DNS
 * A-record to add, a DNS-verify gate, and the one-click issue button.
 */
export default function ServerTlsCard({ server, canEdit }: { server: AsteriskServer; canEdit: boolean }) {
  const verifyMutation = useVerifyServerDns()
  const issueMutation = useIssueServerCert()
  const suggested = server.tlsFqdn || `${slugifyName(server.name)}.${server.baseDomain}`
  const [fqdn, setFqdn] = useState(suggested)
  const [verify, setVerify] = useState<AsteriskDnsVerifyResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [now] = useState(() => Date.now())

  const active = server.tlsStatus === 'active'
  const expiry = server.tlsExpiresAt ? new Date(server.tlsExpiresAt) : null
  const expired = expiry ? expiry.getTime() < now : false

  // Unified status dot: purple when secured + valid, gray otherwise. Full detail on hover.
  const tls = active && !expired
    ? { on: true, label: 'Secured', title: `Secured · ${server.tlsFqdn}${expiry ? ` · expires ${expiry.toLocaleDateString()}` : ''}` }
    : active && expired
    ? { on: false, label: 'Expired', title: `Certificate expired ${expiry?.toLocaleDateString()} · ${server.tlsFqdn}` }
    : server.tlsStatus === 'error'
    ? { on: false, label: 'Last attempt failed', title: 'Certificate issuance failed — expand to retry' }
    : { on: false, label: 'Self-signed', title: 'Self-signed (ARI not yet trusted)' }

  const handleVerify = async () => {
    setError(null)
    try {
      const res = await verifyMutation.mutateAsync({ id: server.id, fqdn })
      setVerify(res)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setError(err.response?.data?.message || 'DNS check failed.')
    }
  }

  const handleIssue = async () => {
    setError(null)
    try {
      await issueMutation.mutateAsync({ id: server.id, fqdn })
      setOpen(false)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } }
      setError(err.response?.data?.message || 'Certificate issuance failed.')
    }
  }

  const canIssue = Boolean(verify?.matches) && !issueMutation.isPending

  return (
    <div className="tls-sec">
      <div className="tls-head">
        <StatusDot on={tls.on} title={tls.title} />
        <span className="tls-title">TLS Certificate</span>
        {canEdit && (
          <button className="link-btn" onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide' : 'Show'}
          </button>
        )}
      </div>

      {canEdit && open && (
        <div className="tls-body">
          <div className="field">
            <label className="col-head">Node FQDN</label>
            <input
              className="in flex"
              value={fqdn}
              onChange={(e) => { setFqdn(e.target.value.trim()); setVerify(null) }}
              placeholder={`node1.${server.baseDomain}`}
            />
          </div>

          <div className="dns-hint">
            <span className="dns-hint-label">Before issuing, add this DNS record at your DNS provider, then verify:</span>
            <div className="dns-row">
              <CopyField value={fqdn} />
              <span className="dns-arrow">→</span>
              <span className="dns-type">A</span>
              <span className="dns-arrow">→</span>
              <CopyField value={server.sshHost} />
            </div>
            <span className="dns-note">DNS can take a few minutes to propagate.</span>
          </div>

          <div className="actions">
            <button className="ghost-btn" onClick={handleVerify} disabled={verifyMutation.isPending || !fqdn}>
              {verifyMutation.isPending ? 'Checking DNS…' : 'Verify DNS'}
            </button>
            <button className="primary-btn" onClick={handleIssue} disabled={!canIssue} title={!verify?.matches ? 'Verify DNS first' : 'Issue certificate'}>
              {issueMutation.isPending ? 'Issuing… (~1 min)' : active ? 'Re-issue certificate' : 'Issue certificate'}
            </button>
          </div>

          {verify && (
            <div className={`result ${verify.matches ? 'ok' : 'bad'}`}>
              {verify.matches
                ? <><Check size={13} /> {verify.fqdn} resolves to {verify.expectedIp} — ready to issue.</>
                : <>{verify.fqdn} {verify.resolvedIps.length ? `resolves to ${verify.resolvedIps.join(', ')}` : 'has no A record yet'}, but should point to {verify.expectedIp}. Add/fix the record and re-verify.</>}
            </div>
          )}

          {(error || (server.tlsStatus === 'error' && server.tlsLastError)) && (
            <pre className="tls-error">{error || server.tlsLastError}</pre>
          )}
        </div>
      )}

      <style jsx>{`
        /* ---- TLS section: unified with the Firewall/Trunks sections ---- */
        .tls-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .tls-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .tls-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 13px; cursor: pointer; padding: 0; font-family: inherit; }
        .link-btn:hover { text-decoration: underline; }
        .tls-body { margin-top: 12px; max-width: 560px; display: flex; flex-direction: column; gap: 14px; }

        .field { display: flex; flex-direction: column; gap: 6px; }
        .col-head { font-size: 11px; font-weight: 600; letter-spacing: 0.4px; text-transform: uppercase; color: #787774; }
        .in { height: 32px; padding: 0 10px; border: 1px solid #e9e9e7; border-radius: 6px; font-size: 13px; color: #37352f; outline: none; box-sizing: border-box; font-family: inherit; }
        .in:focus { border-color: var(--app-accent, #4f46e5); box-shadow: 0 0 0 2px var(--app-accent-ring, rgba(79,70,229,0.15)); }
        .in.flex { width: 100%; }

        .dns-hint { background: #fbfbfa; border: 1px solid #ececea; border-radius: 6px; padding: 10px 12px; }
        .dns-hint-label { font-size: 13px; color: #787774; display: block; margin-bottom: 8px; }
        .dns-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .dns-arrow { color: #b4b2ad; font-size: 13px; }
        .dns-type { font-size: 12px; font-weight: 600; color: #37352f; background: #efeeec; border-radius: 4px; padding: 2px 8px; font-family: inherit; }
        .dns-note { display: block; margin-top: 8px; font-size: 12px; color: #a1a09c; }
        .copy-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #e1e0dd; background: #fff; border-radius: 5px; padding: 3px 8px; cursor: pointer; font-family: inherit; }
        .copy-chip:hover { background: #fcfcfb; }
        .copy-chip code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #37352f; }

        .actions { display: flex; gap: 10px; flex-wrap: wrap; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .primary-btn { padding: 8px 18px; background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }

        .result { font-size: 13px; display: inline-flex; align-items: center; gap: 6px; }
        .result.ok { color: #15803d; }
        .result.bad { color: #b45309; }
        .tls-error { font-size: 12px; color: #c0362c; background: #fce8e6; border: 1px solid #f0b8b4; border-radius: 6px; padding: 8px 10px; white-space: pre-wrap; margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
      `}</style>
    </div>
  )
}
