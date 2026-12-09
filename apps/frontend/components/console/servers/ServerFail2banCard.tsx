'use client'

import { useState } from 'react'
import type { AsteriskServer, BoxFail2banWhitelistEntry } from '@wisecall/types'
import StatusDot from '@/components/ui/StatusDot'
import { useServerFail2ban, useServerFail2banUnban, useServerFail2banWhitelist, useServerFail2banSettings } from '@/hooks/use-asterisk-fail2ban'
import { useServerSectionStatus } from '@/hooks/use-asterisk-section-status'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

/**
 * Per-server Fail2ban section (nested in the server card, directly under Firewall). Reads/edits
 * the box's live fail2ban state over SSH — jail status, banned IPs (unban), trusted IPs
 * (ignoreip), and the asterisk jail ban settings. Mirrors the compact Firewall card styling.
 * Collapsed by default; only queries the box when expanded.
 */
export default function ServerFail2banCard({ server, canEdit }: { server: AsteriskServer; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const { data: section } = useServerSectionStatus(server.id)
  const { data: f2b, isLoading, error } = useServerFail2ban(server.id, { enabled: open })
  const unbanMut = useServerFail2banUnban(server.id)
  const whitelistMut = useServerFail2banWhitelist(server.id)
  const settingsMut = useServerFail2banSettings(server.id)

  const [newIp, setNewIp] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<BoxFail2banWhitelistEntry | null>(null)
  const [confirmText, setConfirmText] = useState('')

  // Ban settings are edited locally and saved explicitly; seed from the box on load.
  const [bantime, setBantime] = useState('')
  const [findtime, setFindtime] = useState('')
  const [maxretry, setMaxretry] = useState('')
  const [syncedF2b, setSyncedF2b] = useState<typeof f2b>(undefined)
  if (f2b && f2b !== syncedF2b) {
    setSyncedF2b(f2b)
    setBantime(f2b.settings.bantime != null ? String(f2b.settings.bantime) : '')
    setFindtime(f2b.settings.findtime != null ? String(f2b.settings.findtime) : '')
    setMaxretry(f2b.settings.maxretry != null ? String(f2b.settings.maxretry) : '')
  }

  const busy = unbanMut.isPending || whitelistMut.isPending || settingsMut.isPending

  const addIp = async () => {
    setActionError(null)
    const ip = newIp.trim()
    if (!ip) return
    try {
      await whitelistMut.mutateAsync({ ip, action: 'add' })
      setNewIp('')
    } catch (e) {
      setActionError(errMessage(e, 'Failed to add trusted IP'))
    }
  }

  const confirmRemoveIp = async () => {
    if (!removeTarget) return
    setActionError(null)
    try {
      await whitelistMut.mutateAsync({ ip: removeTarget.ip, action: 'remove' })
      setRemoveTarget(null)
      setConfirmText('')
    } catch (e) {
      setActionError(errMessage(e, 'Failed to remove trusted IP'))
    }
  }

  const unban = async (ip: string) => {
    setActionError(null)
    try {
      await unbanMut.mutateAsync({ ip })
    } catch (e) {
      setActionError(errMessage(e, 'Failed to unban IP'))
    }
  }

  const settingsDirty = !!f2b && (
    bantime !== (f2b.settings.bantime != null ? String(f2b.settings.bantime) : '') ||
    findtime !== (f2b.settings.findtime != null ? String(f2b.settings.findtime) : '') ||
    maxretry !== (f2b.settings.maxretry != null ? String(f2b.settings.maxretry) : '')
  )

  const saveSettings = async () => {
    setActionError(null)
    const bt = Number(bantime)
    const ft = Number(findtime)
    const mr = Number(maxretry)
    if (!Number.isInteger(bt) || bt < 1) { setActionError('Ban time must be a whole number of seconds (1 and up)'); return }
    if (!Number.isInteger(ft) || ft < 1) { setActionError('Find time must be a whole number of seconds (1 and up)'); return }
    if (!Number.isInteger(mr) || mr < 1 || mr > 100) { setActionError('Max retries must be a whole number between 1 and 100'); return }
    try {
      await settingsMut.mutateAsync({ bantime: bt, findtime: ft, maxretry: mr })
    } catch (e) {
      setActionError(errMessage(e, 'Failed to update ban settings'))
    }
  }

  return (
    <div className="fw-sec">
      <div className="fw-head">
        <StatusDot on={section?.fail2ban?.active} title={section?.fail2ban?.active ? 'fail2ban running' : 'fail2ban inactive'} />
        <span className="fw-title">Fail2ban</span>
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div className="fw-body">
          {isLoading ? (
            <div className="muted">Connecting to box over SSH…</div>
          ) : error || !f2b ? (
            <div className="err">{errMessage(error, 'Failed to read fail2ban status from the box.')}</div>
          ) : (
            <>
              {actionError && <div className="err-line">{actionError}</div>}

              <div className="summary">
                <span className="mono">{f2b.jail.currentlyBanned}</span> banned now
                <span className="dot">·</span>
                <span className="mono">{f2b.jail.totalBanned}</span> total
                <span className="dot">·</span>
                <span className="mono">{f2b.jail.currentlyFailed}</span> currently failing
              </div>

              <div className="fw-cols">
                {/* Banned IPs */}
                <div className="fw-col">
                  <div className="col-head">Banned IPs</div>
                  <div className="rows">
                    {f2b.jail.bannedIps.length === 0 ? (
                      <div className="muted sm">None</div>
                    ) : (
                      f2b.jail.bannedIps.map((ip) => (
                        <div key={ip} className="row">
                          <span className="mono">{ip}</span>
                          {canEdit && <button className="txt" onClick={() => unban(ip)} disabled={busy}>unban</button>}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Trusted IPs (ignoreip) */}
                <div className="fw-col">
                  <div className="col-head">Trusted IPs <span className="col-note">never banned</span></div>
                  <div className="rows">
                    {f2b.whitelist.length === 0 ? (
                      <div className="muted sm">None</div>
                    ) : (
                      f2b.whitelist.map((w) => (
                        <div key={w.ip} className="row">
                          <span className="mono">{w.ip}</span>
                          {w.protected ? (
                            <span className="lock">locked</span>
                          ) : canEdit && (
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
                  {canEdit && (
                    <div className="add-row">
                      <input
                        className="in flex"
                        placeholder="IP or CIDR"
                        value={newIp}
                        onChange={(e) => setNewIp(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && addIp()}
                        disabled={busy}
                      />
                      <button className="txt add" onClick={addIp} disabled={busy || !newIp.trim()}>+ add</button>
                    </div>
                  )}
                </div>
              </div>

              {/* Ban settings */}
              <div className="col-head mt">Ban Settings <span className="col-note">asterisk jail</span></div>
              <div className="settings-row">
                <label className="field">
                  <span>Ban time (s)</span>
                  <input
                    className="in num"
                    value={bantime}
                    inputMode="numeric"
                    onChange={(e) => setBantime(e.target.value.replace(/[^0-9]/g, ''))}
                    disabled={busy || !canEdit}
                  />
                </label>
                <label className="field">
                  <span>Find time (s)</span>
                  <input
                    className="in num"
                    value={findtime}
                    inputMode="numeric"
                    onChange={(e) => setFindtime(e.target.value.replace(/[^0-9]/g, ''))}
                    disabled={busy || !canEdit}
                  />
                </label>
                <label className="field">
                  <span>Max retries</span>
                  <input
                    className="in num"
                    value={maxretry}
                    inputMode="numeric"
                    onChange={(e) => setMaxretry(e.target.value.replace(/[^0-9]/g, ''))}
                    disabled={busy || !canEdit}
                  />
                </label>
                {canEdit && (
                  <button className="txt add save" onClick={saveSettings} disabled={busy || !settingsDirty}>
                    {settingsMut.isPending ? 'Saving…' : 'Save'}
                  </button>
                )}
              </div>

              <div className="foot">
                Bans apply to the box&apos;s <span className="mono">{f2b.jail.name}</span> jail over SSH, reading{' '}
                <span className="mono">{f2b.logPath}</span>. Control IP
                {f2b.wisecallIp ? ` ${f2b.wisecallIp}` : ''} and localhost are always trusted and can never be banned.
              </div>
            </>
          )}
        </div>
      )}

      {removeTarget && (
        <div className="modal-overlay" onClick={() => setRemoveTarget(null)}>
          <div className="modal modal-narrow" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">Remove trusted IP</div>
            <p className="modal-body">
              Stop trusting <strong>{removeTarget.ip}</strong> on <strong>{server.name}</strong>. fail2ban will be able
              to ban this IP again if it trips the jail.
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
                {busy ? 'Removing…' : 'Remove IP'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        /* ---- Fail2ban section: unified with the Firewall card styling ---- */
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

        .summary { font-size: 13px; color: #787774; margin-bottom: 14px; }
        .summary .mono { color: #37352f; font-weight: 600; }
        .summary .dot { margin: 0 8px; color: #d7d5d1; }

        .fw-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px; }
        @media (max-width: 720px) { .fw-cols { grid-template-columns: 1fr; gap: 20px; } }

        .col-head { font-size: 11px; font-weight: 600; letter-spacing: 0.4px; text-transform: uppercase; color: #787774; margin-bottom: 10px; }
        .col-head.mt { margin-top: 18px; }
        .col-note { font-weight: 400; text-transform: none; letter-spacing: 0; color: #9ca3af; margin-left: 6px; }

        .rows { display: flex; flex-direction: column; }
        .row { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 13px; color: #37352f; border-bottom: 1px solid #f4f3f1; }
        .row:last-child { border-bottom: none; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; }
        .lock { margin-left: auto; font-size: 13px; color: #9ca3af; }

        .row .txt { margin-left: auto; }
        .txt { background: none; border: none; padding: 0; font-size: 13px; cursor: pointer; color: #6b7280; white-space: nowrap; font-family: inherit; }
        .txt:hover:not(:disabled) { text-decoration: underline; }
        .txt:disabled { opacity: 0.45; cursor: not-allowed; }
        .txt.danger:hover:not(:disabled) { color: #c0362c; }
        .txt.add { color: var(--app-accent, #4f46e5); }

        .add-row { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
        .in { height: 32px; padding: 0 10px; border: 1px solid #e9e9e7; border-radius: 6px; font-size: 13px; color: #37352f; outline: none; box-sizing: border-box; font-family: inherit; }
        .in:focus { border-color: var(--app-accent, #4f46e5); box-shadow: 0 0 0 2px var(--app-accent-ring, rgba(79,70,229,0.15)); }
        .in.flex { flex: 1 1 60px; min-width: 0; }
        .in.num { width: 100%; }

        .settings-row { display: flex; gap: 14px; align-items: flex-end; flex-wrap: wrap; }
        .field { display: flex; flex-direction: column; gap: 5px; flex: 0 0 120px; }
        .field span { font-size: 11px; font-weight: 600; letter-spacing: 0.3px; text-transform: uppercase; color: #787774; }
        .txt.save { margin-bottom: 8px; }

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
