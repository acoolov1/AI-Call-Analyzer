'use client'

import { useState } from 'react'
import type { AsteriskTrunk, AsteriskTrunkInput, AsteriskTrunkAuthMode } from '@wisecall/types'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

type TrunkForm = {
  name: string
  sipServer: string
  sipServerPort: string
  authMode: AsteriskTrunkAuthMode
  authUsername: string
  authPassword: string
  register: 'none' | 'send'
  transport: '' | 'udp' | 'tcp' | 'tls'
  fromDomain: string
  matchHosts: string
  codecs: string
  expiration: string
}

const emptyForm: TrunkForm = {
  name: '',
  sipServer: '',
  sipServerPort: '5060',
  authMode: 'ip',
  authUsername: '',
  authPassword: '',
  register: 'none',
  transport: '',
  fromDomain: '',
  matchHosts: '',
  codecs: '',
  expiration: '300',
}

function formFromTrunk(t: AsteriskTrunk): TrunkForm {
  return {
    name: t.name,
    sipServer: t.sipServer,
    sipServerPort: String(t.sipServerPort),
    authMode: t.authMode,
    authUsername: t.authUsername,
    authPassword: '',
    register: t.register,
    transport: (t.transport as TrunkForm['transport']) || '',
    fromDomain: t.fromDomain,
    matchHosts: t.matchHosts,
    codecs: t.codecs,
    expiration: String(t.expiration),
  }
}

export interface TrunkFormModalProps {
  /** null => create; a trunk => edit that trunk. */
  trunk: AsteriskTrunk | null
  /** Dialog title; defaults to New/Edit Trunk. */
  titleCreate?: string
  titleEdit?: string
  busy: boolean
  /** Runs the create/update mutation; throw to surface an error in the modal. */
  onSave: (payload: AsteriskTrunkInput) => Promise<void>
  onCancel: () => void
}

/**
 * Standard wisecall route-style add/edit trunk dialog. Self-contained (owns its form state,
 * validation, payload shaping, and styles) so it renders identically for system (server-side)
 * and tenant trunks. Mount it only while open (form seeds once from `trunk`).
 */
export default function TrunkFormModal({ trunk, titleCreate, titleEdit, busy, onSave, onCancel }: TrunkFormModalProps) {
  const editing = trunk !== null
  const [form, setForm] = useState<TrunkForm>(trunk ? formFromTrunk(trunk) : emptyForm)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof TrunkForm, v: string) => setForm((p) => ({ ...p, [k]: v }))

  const buildPayload = (): AsteriskTrunkInput => {
    const p: AsteriskTrunkInput = {
      name: form.name.trim(),
      sipServer: form.sipServer.trim(),
      sipServerPort: Number(form.sipServerPort) || 5060,
      authMode: form.authMode,
      transport: form.transport,
      fromDomain: form.fromDomain.trim(),
      codecs: form.codecs.trim(),
      expiration: Number(form.expiration) || 300,
    }
    if (form.authMode === 'userpass') {
      p.authUsername = form.authUsername.trim()
      p.register = form.register
      if (form.authPassword) p.authPassword = form.authPassword
    } else {
      p.matchHosts = form.matchHosts.trim()
    }
    return p
  }

  const handleSave = async () => {
    setError(null)
    if (!form.name.trim()) { setError('Trunk name is required.'); return }
    if (!form.sipServer.trim()) { setError('SIP server is required.'); return }
    if (form.authMode === 'userpass' && !form.authUsername.trim()) {
      setError('Auth username is required for a credentials trunk.'); return
    }
    if (!editing && form.authMode === 'userpass' && form.register === 'send' && !form.authPassword) {
      setError('A secret is required to register a credentials trunk.'); return
    }
    try {
      await onSave(buildPayload())
    } catch (e) {
      setError(errMessage(e, 'Failed to save trunk.'))
    }
  }

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">{editing ? (titleEdit || 'Edit Trunk') : (titleCreate || 'New Trunk')}</h2>
        {error && <div className="notification error">{error}</div>}

        <div className="modal-row">
          <div className="modal-field modal-field-half">
            <label>Trunk Name</label>
            <input className="text-input" value={form.name} placeholder="e.g. sip.us" disabled={editing}
              onChange={(e) => set('name', e.target.value)} autoFocus />
          </div>
          <div className="modal-field modal-field-half">
            <label>Authentication</label>
            <select className="text-input" value={form.authMode} onChange={(e) => set('authMode', e.target.value)}>
              <option value="ip">IP based (no auth)</option>
              <option value="userpass">Username / password</option>
            </select>
          </div>
        </div>

        <div className="modal-row">
          <div className="modal-field modal-field-half">
            <label>SIP Server (host)</label>
            <input className="text-input" value={form.sipServer} placeholder="gw4.sip.us"
              onChange={(e) => set('sipServer', e.target.value)} />
          </div>
          <div className="modal-field modal-field-half">
            <label>SIP Server Port</label>
            <input className="text-input" value={form.sipServerPort} placeholder="5060" inputMode="numeric"
              onChange={(e) => set('sipServerPort', e.target.value)} />
          </div>
        </div>

        <div className="modal-row">
          <div className="modal-field modal-field-half">
            <label>Transport</label>
            <select className="text-input" value={form.transport} onChange={(e) => set('transport', e.target.value)}>
              <option value="">UDP (default)</option>
              <option value="udp">UDP</option>
              <option value="tcp">TCP</option>
              <option value="tls">TLS</option>
            </select>
          </div>
          <div className="modal-field modal-field-half">
            <label>From Domain (optional)</label>
            <input className="text-input" value={form.fromDomain} placeholder="gw4.sip.us"
              onChange={(e) => set('fromDomain', e.target.value)} />
          </div>
        </div>

        {form.authMode === 'userpass' ? (
          <>
            <div className="modal-row">
              <div className="modal-field modal-field-half">
                <label>Auth Username</label>
                <input className="text-input" value={form.authUsername} placeholder="provider username"
                  onChange={(e) => set('authUsername', e.target.value)} />
              </div>
              <div className="modal-field modal-field-half">
                <label>Secret {editing ? '(leave blank to keep)' : ''}</label>
                <input className="text-input" type="password" value={form.authPassword} placeholder="provider password"
                  onChange={(e) => set('authPassword', e.target.value)} />
              </div>
            </div>
            <div className="modal-field">
              <label>Registration</label>
              <select className="text-input" value={form.register} onChange={(e) => set('register', e.target.value)}>
                <option value="none">None</option>
                <option value="send">Send (register to provider)</option>
              </select>
            </div>
          </>
        ) : (
          <div className="modal-field">
            <label>Match Hosts (optional)</label>
            <input className="text-input" value={form.matchHosts} placeholder="defaults to SIP server"
              onChange={(e) => set('matchHosts', e.target.value)} />
          </div>
        )}

        <div className="modal-row">
          <div className="modal-field modal-field-half">
            <label>Codecs (optional)</label>
            <input className="text-input" value={form.codecs} placeholder="ulaw,alaw,gsm,g726,g722"
              onChange={(e) => set('codecs', e.target.value)} />
          </div>
          <div className="modal-field modal-field-half">
            <label>Registration Expiry (s)</label>
            <input className="text-input" value={form.expiration} placeholder="300" inputMode="numeric"
              onChange={(e) => set('expiration', e.target.value)} />
          </div>
        </div>

        <div className="modal-actions">
          <button className="ghost-btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="primary-btn" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save' : 'Create'}
          </button>
        </div>
      </div>

      <style jsx>{`
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 560px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-row { display: flex; gap: 12px; }
        .modal-field { margin-bottom: 16px; }
        .modal-field-half { flex: 1; min-width: 0; }
        .modal-field label { display: block; font-size: 12px; font-weight: 600; color: #37352f; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.3px; }
        .text-input { width: 100%; border: 1px solid #e9e9e7; border-radius: 7px; padding: 9px 12px; background: #fff; font-size: 13px; color: #37352f; box-sizing: border-box; font-family: inherit; }
        .text-input:focus { outline: none; border-color: var(--app-accent, #4f46e5); box-shadow: 0 0 0 2px var(--app-accent-ring, rgba(79,70,229,0.15)); }
        .text-input:disabled { background: #f7f6f3; color: #a5a5a0; cursor: not-allowed; }
        .notification { padding: 10px 16px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
        .notification.error { background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .primary-btn { padding: 8px 18px; background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </div>
  )
}
