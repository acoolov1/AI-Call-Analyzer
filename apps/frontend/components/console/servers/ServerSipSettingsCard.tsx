'use client'

import { useState } from 'react'
import type { AsteriskServer, AsteriskSipSettings, AsteriskSipSettingsView } from '@wisecall/types'
import StatusDot from '@/components/ui/StatusDot'
import { useServerSectionStatus } from '@/hooks/use-asterisk-section-status'
import { useApplyServerSipSettings, useServerSipSettings } from '@/hooks/use-asterisk-server-sip-settings'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

const PORT_FIELDS = [
  ['udpPort', 'UDP port'],
  ['tcpPort', 'TCP port'],
  ['tlsPort', 'TLS port'],
  ['wssPort', 'WSS port'],
] as const
const RTP_FIELDS = [
  ['rtpStart', 'RTP start'],
  ['rtpEnd', 'RTP end'],
] as const
type NumberField = (typeof PORT_FIELDS)[number][0] | (typeof RTP_FIELDS)[number][0]

/** Changing these restarts Asterisk (PJSIP can't rebind a running transport). */
const TRANSPORT_FIELDS = ['udpPort', 'tcpPort', 'tlsPort', 'wssPort', 'externalAddress', 'localNets'] as const

type Form = Record<NumberField, string> & { externalAddress: string; localNets: string[]; stunServer: string }

function toForm(s: AsteriskSipSettings): Form {
  return {
    udpPort: String(s.udpPort),
    tcpPort: String(s.tcpPort),
    tlsPort: String(s.tlsPort),
    wssPort: String(s.wssPort),
    rtpStart: String(s.rtpStart),
    rtpEnd: String(s.rtpEnd),
    externalAddress: s.externalAddress,
    localNets: s.localNets,
    stunServer: s.stunServer,
  }
}

function fromForm(f: Form): AsteriskSipSettings {
  return {
    udpPort: Number(f.udpPort),
    tcpPort: Number(f.tcpPort),
    tlsPort: Number(f.tlsPort),
    wssPort: Number(f.wssPort),
    rtpStart: Number(f.rtpStart),
    rtpEnd: Number(f.rtpEnd),
    externalAddress: f.externalAddress.trim(),
    localNets: f.localNets,
    stunServer: f.stunServer.trim(),
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Per-server SIP Settings section (nested in the server card, between Logs and Trunks): the
 * box's transport ports, RTP range, NAT and STUN. Independent of the Yealink provisioning
 * ports and the firewall. Collapsed by default; only reads the box when expanded.
 */
export default function ServerSipSettingsCard({ server, canEdit }: { server: AsteriskServer; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const { data: section } = useServerSectionStatus(server.id)
  const { data: view, isLoading, error } = useServerSipSettings(server.id, { enabled: open })
  const applyMut = useApplyServerSipSettings(server.id)

  const [form, setForm] = useState<Form | null>(null)
  const [newNet, setNewNet] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [confirmText, setConfirmText] = useState('')

  const [syncedView, setSyncedView] = useState<AsteriskSipSettingsView | undefined>(undefined)
  if (view && view !== syncedView) {
    setSyncedView(view)
    setForm(toForm(view.settings))
  }

  const busy = applyMut.isPending
  const next = form ? fromForm(form) : null
  const dirty = !!view && !!next && !same(next, view.settings)
  const restartNeeded = !!view && !!next && TRANSPORT_FIELDS.some((f) => !same(view.live[f], next[f]))

  const sipInSync = section?.sip?.inSync
  const dotState = sipInSync == null ? 'off' : sipInSync ? 'on' : 'warn'
  const dotTitle = sipInSync == null
    ? 'SIP settings not read from the box'
    : sipInSync ? 'Box runs the saved SIP settings' : 'Box differs from the saved SIP settings'

  const setField = (field: keyof Form, value: string) => setForm((f) => (f ? { ...f, [field]: value } : f))

  const addNet = () => {
    const net = newNet.trim()
    if (!net || !form) return
    if (!form.localNets.includes(net)) setForm({ ...form, localNets: [...form.localNets, net] })
    setNewNet('')
  }

  const save = async (withRestart: boolean) => {
    if (!next) return
    setActionError(null)
    setNotice(null)
    try {
      const result = await applyMut.mutateAsync({ ...next, confirmRestart: withRestart })
      setConfirmRestart(false)
      setConfirmText('')
      setNotice(result.restarted ? 'Saved. Asterisk restarted with the new settings.' : 'Saved and applied.')
    } catch (e) {
      setConfirmRestart(false)
      setActionError(errMessage(e, 'Failed to apply SIP settings'))
    }
  }

  const onSave = () => {
    if (!restartNeeded) return save(false)
    setConfirmText('')
    setConfirmRestart(true)
  }

  return (
    <div className="fw-sec">
      <div className="fw-head">
        <StatusDot state={dotState} title={dotTitle} />
        <span className="fw-title">SIP Settings</span>
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div className="fw-body">
          {isLoading ? (
            <div className="muted">Connecting to box over SSH…</div>
          ) : error || !view || !form ? (
            <div className="err">{errMessage(error, 'Failed to read SIP settings from the box.')}</div>
          ) : (
            <>
              {actionError && <div className="err-line">{actionError}</div>}
              {notice && <div className="ok-line">{notice}</div>}

              <div className="summary">
                {view.inSync
                  ? 'The box is running these settings.'
                  : 'The box differs from these settings. Save to apply them.'}
              </div>

              <div className="col-head">Transports <span className="col-note">ports Asterisk listens on</span></div>
              <div className="settings-row">
                {PORT_FIELDS.map(([field, label]) => (
                  <label key={field} className="field">
                    <span>{label}</span>
                    <input
                      className="in num"
                      value={form[field]}
                      inputMode="numeric"
                      onChange={(e) => setField(field, e.target.value.replace(/[^0-9]/g, ''))}
                      disabled={busy || !canEdit}
                    />
                  </label>
                ))}
              </div>

              <div className="col-head mt">Media <span className="col-note">RTP audio ports</span></div>
              <div className="settings-row">
                {RTP_FIELDS.map(([field, label]) => (
                  <label key={field} className="field">
                    <span>{label}</span>
                    <input
                      className="in num"
                      value={form[field]}
                      inputMode="numeric"
                      onChange={(e) => setField(field, e.target.value.replace(/[^0-9]/g, ''))}
                      disabled={busy || !canEdit}
                    />
                  </label>
                ))}
                <label className="field wide">
                  <span>STUN server</span>
                  <input
                    className="in num"
                    value={form.stunServer}
                    placeholder="None"
                    onChange={(e) => setField('stunServer', e.target.value)}
                    disabled={busy || !canEdit}
                  />
                </label>
              </div>

              <div className="col-head mt">NAT <span className="col-note">only when the box sits behind NAT</span></div>
              <div className="fw-cols">
                <div className="fw-col">
                  <label className="field wide">
                    <span>External address</span>
                    <input
                      className="in num"
                      value={form.externalAddress}
                      placeholder="None (public IP on the box)"
                      onChange={(e) => setField('externalAddress', e.target.value)}
                      disabled={busy || !canEdit}
                    />
                  </label>
                </div>
                <div className="fw-col">
                  <div className="sub-head">Local networks</div>
                  <div className="rows">
                    {form.localNets.length === 0 ? (
                      <div className="muted sm">None</div>
                    ) : (
                      form.localNets.map((net) => (
                        <div key={net} className="row">
                          <span className="mono">{net}</span>
                          {canEdit && (
                            <button
                              className="txt danger"
                              onClick={() => setForm({ ...form, localNets: form.localNets.filter((n) => n !== net) })}
                              disabled={busy}
                            >
                              remove
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {canEdit && (
                    <div className="add-row">
                      <input
                        className="in flex"
                        placeholder="CIDR, e.g. 192.168.1.0/24"
                        value={newNet}
                        onChange={(e) => setNewNet(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && addNet()}
                        disabled={busy}
                      />
                      <button className="txt add" onClick={addNet} disabled={busy || !newNet.trim()}>+ add</button>
                    </div>
                  )}
                </div>
              </div>

              {canEdit && (
                <div className="actions">
                  <button className="txt add" onClick={onSave} disabled={busy || (!dirty && view.inSync)}>
                    {busy ? 'Applying…' : restartNeeded ? 'Save & restart Asterisk' : 'Save'}
                  </button>
                  {dirty && (
                    <button className="txt" onClick={() => setForm(toForm(view.settings))} disabled={busy}>
                      reset
                    </button>
                  )}
                </div>
              )}

              <div className="foot">
                Saving rewrites the box&apos;s <span className="mono">rtp.conf</span>, <span className="mono">http.conf</span> and
                PJSIP transports. Changing ports, the external address or local networks restarts Asterisk, which drops
                active calls. The WSS port is also where WiseCall reaches ARI over TLS. The firewall and the Yealink
                provisioning ports are not changed.
              </div>
            </>
          )}
        </div>
      )}

      {confirmRestart && (
        <div className="modal-overlay" onClick={() => setConfirmRestart(false)}>
          <div className="modal modal-narrow" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">Restart Asterisk</div>
            <p className="modal-body">
              These changes restart Asterisk on <strong>{server.name}</strong>. Every active call on this server drops,
              and phones re-register on the new ports.
            </p>
            <label className="modal-field">
              <span>Type proceed to confirm</span>
              <input
                value={confirmText}
                placeholder="proceed"
                autoFocus
                onChange={(e) => setConfirmText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && confirmText.trim() === 'proceed' && save(true)}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="ghost-btn" onClick={() => setConfirmRestart(false)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="delete-btn" onClick={() => save(true)} disabled={busy || confirmText.trim() !== 'proceed'}>
                {busy ? 'Restarting…' : 'Save & restart'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        /* ---- SIP Settings section: unified with the Firewall card styling ---- */
        .fw-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .fw-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .fw-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 13px; cursor: pointer; padding: 0; font-family: inherit; }
        .link-btn:hover { text-decoration: underline; }
        .fw-body { margin-top: 12px; }
        .muted { color: #9ca3af; font-size: 13px; }
        .muted.sm { font-size: 13px; padding: 2px 0; }
        .err { color: #c0362c; font-size: 13px; }
        .err-line { color: #c0362c; font-size: 13px; margin-bottom: 10px; }
        .ok-line { color: #15803d; font-size: 13px; margin-bottom: 10px; }

        .summary { font-size: 13px; color: #787774; margin-bottom: 14px; }

        .fw-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px; }
        @media (max-width: 720px) { .fw-cols { grid-template-columns: 1fr; gap: 20px; } }

        .col-head { font-size: 11px; font-weight: 600; letter-spacing: 0.4px; text-transform: uppercase; color: #787774; margin-bottom: 10px; }
        .col-head.mt { margin-top: 18px; }
        .col-note { font-weight: 400; text-transform: none; letter-spacing: 0; color: #9ca3af; margin-left: 6px; }
        .sub-head { font-size: 11px; font-weight: 600; letter-spacing: 0.3px; text-transform: uppercase; color: #787774; margin-bottom: 5px; }

        .rows { display: flex; flex-direction: column; }
        .row { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 13px; color: #37352f; border-bottom: 1px solid #f4f3f1; }
        .row:last-child { border-bottom: none; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; }

        .row .txt { margin-left: auto; }
        .txt { background: none; border: none; padding: 0; font-size: 13px; cursor: pointer; color: #6b7280; white-space: nowrap; font-family: inherit; }
        .txt:hover:not(:disabled) { text-decoration: underline; }
        .txt:disabled { opacity: 0.45; cursor: not-allowed; }
        .txt.danger:hover:not(:disabled) { color: #c0362c; }
        .txt.add { color: var(--app-accent, #4f46e5); }

        .add-row { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
        .in { height: 32px; padding: 0 10px; border: 1px solid #e9e9e7; border-radius: 6px; font-size: 13px; color: #37352f; outline: none; box-sizing: border-box; font-family: inherit; }
        .in:focus { border-color: var(--app-accent, #4f46e5); box-shadow: 0 0 0 2px var(--app-accent-ring, rgba(79,70,229,0.15)); }
        .in:disabled { background: #fafaf9; }
        .in.flex { flex: 1 1 60px; min-width: 0; }
        .in.num { width: 100%; }

        .settings-row { display: flex; gap: 14px; align-items: flex-end; flex-wrap: wrap; }
        .field { display: flex; flex-direction: column; gap: 5px; flex: 0 0 120px; }
        .field.wide { flex: 0 1 260px; }
        .field span { font-size: 11px; font-weight: 600; letter-spacing: 0.3px; text-transform: uppercase; color: #787774; }

        .actions { display: flex; gap: 16px; align-items: center; margin-top: 18px; }

        .foot { margin-top: 16px; font-size: 13px; color: #9ca3af; line-height: 1.5; }
        .foot .mono { color: #787774; }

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
