'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Phone, PhoneOff, Mic, MicOff, Delete, User } from 'lucide-react'
import apiClient from '@/lib/api-client'
import {
  UserAgent,
  Registerer,
  RegistererState,
  Inviter,
  Invitation,
  Session,
  SessionState,
} from 'sip.js'

// Max time (ms) SIP.js waits for ICE gathering before sending the SDP. Kept short so call
// setup is near-instant like native SIP phones; see sessionDescriptionHandlerFactoryOptions.
const ICE_GATHERING_TIMEOUT_MS = 1000

// iPhone-style keypad: digit + the letters printed beneath it.
const DIAL_KEYS: { k: string; sub?: string }[] = [
  { k: '1' }, { k: '2', sub: 'ABC' }, { k: '3', sub: 'DEF' },
  { k: '4', sub: 'GHI' }, { k: '5', sub: 'JKL' }, { k: '6', sub: 'MNO' },
  { k: '7', sub: 'PQRS' }, { k: '8', sub: 'TUV' }, { k: '9', sub: 'WXYZ' },
  { k: '*' }, { k: '0', sub: '+' }, { k: '#' },
]

type Creds = {
  wssUrl: string
  wsPath: string
  sipUri: string
  authUser: string
  password: string
  displayName: string
  deskExtension?: string
  iceServers: RTCIceServer[]
  proxyToken: string
}

type CallState = 'idle' | 'connecting' | 'ringing' | 'incoming' | 'in-call' | 'ended'

/** Two-letter avatar initials from a display name ("Inna Akulov" -> "IA"). */
function initialsOf(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return ''
  const first = parts[0][0] || ''
  const last = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return (first + last).toUpperCase()
}

export default function WebphonePage() {
  const { status } = useSession()

  const [regState, setRegState] = useState<'unregistered' | 'registering' | 'registered' | 'failed'>('unregistered')
  const [callState, setCallState] = useState<CallState>('idle')
  const [dialInput, setDialInput] = useState('')
  const [statusText, setStatusText] = useState('Initializing...')
  const [remoteId, setRemoteId] = useState('')
  const [remoteName, setRemoteName] = useState('')
  const [muted, setMuted] = useState(false)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [identity, setIdentity] = useState<{ ext: string; name: string }>({ ext: '', name: '' })

  const uaRef = useRef<UserAgent | null>(null)
  const registererRef = useRef<Registerer | null>(null)
  const sessionRef = useRef<Session | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  // Extension -> display name, loaded once from WiseCall's cached directory (no PBX call).
  const directoryRef = useRef<Map<string, string>>(new Map())
  // Always-current placeCall, so the global key handler can stay bound without going stale.
  const placeCallRef = useRef<() => void>(() => {})

  const lookupName = useCallback((num: string) => directoryRef.current.get(String(num ?? '').trim()) || '', [])

  const cleanupSession = useCallback(() => {
    sessionRef.current = null
    setMuted(false)
    setRemoteId('')
    setRemoteName('')
  }, [])

  const setupRemoteMedia = useCallback((session: Session) => {
    const sdh: any = session.sessionDescriptionHandler
    const pc: RTCPeerConnection | undefined = sdh?.peerConnection
    if (!pc || !audioRef.current) return
    const remoteStream = new MediaStream()
    pc.getReceivers().forEach((receiver) => {
      if (receiver.track) remoteStream.addTrack(receiver.track)
    })
    audioRef.current.srcObject = remoteStream
    audioRef.current.play().catch(() => { /* autoplay may require interaction */ })
  }, [])

  const attachSessionHandlers = useCallback((session: Session) => {
    session.stateChange.addListener((state: SessionState) => {
      switch (state) {
        case SessionState.Establishing:
          setCallState((prev) => (prev === 'incoming' ? 'incoming' : 'connecting'))
          setStatusText('Connecting…')
          break
        case SessionState.Established:
          setCallState('in-call')
          setStatusText('In call')
          setupRemoteMedia(session)
          break
        case SessionState.Terminated:
          setCallState('ended')
          setStatusText('Call ended')
          cleanupSession()
          setTimeout(() => setCallState('idle'), 1500)
          break
        default:
          break
      }
    })
  }, [cleanupSession, setupRemoteMedia])

  const buildAndStart = useCallback(async (creds: Creds) => {
    setIdentity({ ext: String(creds.deskExtension || creds.authUser || ''), name: creds.displayName || '' })
    const base = creds.wssUrl
      || `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}${creds.wsPath || '/webphone-ws'}`
    const server = `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(creds.proxyToken)}`

    const uri = UserAgent.makeURI(creds.sipUri)
    if (!uri) throw new Error('Invalid SIP URI')

    const ua = new UserAgent({
      uri,
      displayName: creds.displayName,
      authorizationUsername: creds.authUser,
      authorizationPassword: creds.password,
      transportOptions: { server },
      sessionDescriptionHandlerFactoryOptions: {
        // Defensively drop any malformed ICE entries so RTCPeerConnection can never throw
        // "'...' is not a valid URL" on a stray/empty server value.
        peerConnectionConfiguration: {
          iceServers: (creds.iceServers || []).filter(
            (s) => s && typeof s.urls === 'string' && /^(stuns?|turns?):\S+/i.test(s.urls.trim()),
          ),
        },
        // Cap ICE gathering so call setup isn't held hostage by the full gather. SIP.js
        // blocks sending the SDP (on both INVITE and 200-OK) until iceGatheringState hits
        // "complete" OR this timeout fires; its default is 5000ms, which — when the single
        // STUN srflx candidate is slow/blocked — adds a ~5s delay before every call starts.
        // Host candidates (+ whatever srflx arrives within the window) are enough for
        // intra-PBX calls since Asterisk/FreePBX do their own ICE on the media side.
        iceGatheringTimeout: ICE_GATHERING_TIMEOUT_MS,
        constraints: { audio: true, video: false },
      },
      delegate: {
        onInvite: (invitation: Invitation) => {
          if (sessionRef.current) {
            // Busy: reject additional calls.
            invitation.reject().catch(() => { /* noop */ })
            return
          }
          sessionRef.current = invitation
          const num = invitation.remoteIdentity?.uri?.user ? String(invitation.remoteIdentity.uri.user) : ''
          const sipName = invitation.remoteIdentity?.displayName || ''
          // Prefer our own directory name; fall back to the SIP display name (CNAM / external).
          setRemoteId(num || sipName || 'Unknown')
          setRemoteName(lookupName(num) || sipName || '')
          setCallState('incoming')
          setStatusText('Incoming call')
          attachSessionHandlers(invitation)
        },
      },
    })

    uaRef.current = ua
    ua.transport.onDisconnect = () => setStatusText('Signaling disconnected')
    await ua.start()

    const registerer = new Registerer(ua)
    registererRef.current = registerer
    registerer.stateChange.addListener((s: RegistererState) => {
      if (s === RegistererState.Registered) { setRegState('registered'); setStatusText('Ready') }
      else if (s === RegistererState.Unregistered) setRegState('unregistered')
    })
    setRegState('registering')
    setStatusText('Registering...')
    await registerer.register()
  }, [attachSessionHandlers, lookupName])

  useEffect(() => {
    if (status !== 'authenticated') return
    let cancelled = false
    ;(async () => {
      try {
        // Two sources share this dialer:
        //   - FreePBX (default): registers the CURRENT user's own webphone extension.
        //   - Asterisk (?src=asterisk&extId=<id>): registers a specific Asterisk extension's
        //     WebRTC device. Admin scope (userId/accountId) is forwarded so the backend
        //     resolves the right tenant. (Launched per-extension from the Extensions page.)
        const params = new URLSearchParams(window.location.search)
        const src = params.get('src')
        const extId = params.get('extId')

        if (src === 'asterisk') {
          const scopeQs = new URLSearchParams()
          const userId = params.get('userId')
          const accountId = params.get('accountId')
          if (userId) scopeQs.set('userId', userId)
          if (accountId) scopeQs.set('accountId', accountId)
          const qs = scopeQs.toString()
          // With extId: register that specific extension's webphone (admin/test launch from
          // the Extensions page). Without it: register the CURRENT user's OWN webphone
          // (top-left sidebar launcher), resolved by assigned_user_id — parity with FreePBX.
          const base = extId
            ? `/api/v1/integrations/asterisk/extensions/${encodeURIComponent(extId)}/webphone/credentials`
            : '/api/v1/integrations/asterisk/webphone/my-credentials'
          const { data } = await apiClient.get(`${base}${qs ? `?${qs}` : ''}`)
          if (cancelled) return
          await buildAndStart(data.data as Creds)
          return
        }

        // Load the account directory (ext -> name) so we can show names instead of bare
        // numbers. Best-effort: failure here must never block the dialer from registering.
        apiClient
          .get('/api/v1/integrations/freepbx/webphone/directory')
          .then(({ data }) => {
            if (cancelled) return
            const map = new Map<string, string>()
            for (const e of (data?.data?.entries || []) as { ext: string; name: string }[]) {
              if (e?.ext && e?.name) map.set(String(e.ext), String(e.name))
            }
            directoryRef.current = map
          })
          .catch(() => { /* directory is optional */ })

        // Per-extension model: the dialer always registers the CURRENT user's own webphone
        // (their webphone-enabled extension's dedicated WebRTC endpoint).
        const { data } = await apiClient.get('/api/v1/integrations/freepbx/webphone/my-credentials')
        if (cancelled) return
        await buildAndStart(data.data as Creds)
      } catch (e: any) {
        if (cancelled) return
        setRegState('failed')
        setStatusText(e?.response?.data?.error || e?.message || 'Failed to connect')
      }
    })()
    return () => {
      cancelled = true
      try { registererRef.current?.unregister() } catch { /* noop */ }
      try { uaRef.current?.stop() } catch { /* noop */ }
    }
  }, [status, buildAndStart])

  const placeCall = async () => {
    const ua = uaRef.current
    if (!ua || !dialInput.trim() || sessionRef.current) return
    const domain = ua.configuration.uri?.host
    const target = UserAgent.makeURI(`sip:${dialInput.trim()}@${domain}`)
    if (!target) { setStatusText('Invalid number'); return }
    const inviter = new Inviter(ua, target, {
      sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
    })
    const num = dialInput.trim()
    sessionRef.current = inviter
    setRemoteId(num)
    setRemoteName(lookupName(num))
    setCallState('connecting')
    setStatusText('Connecting…')
    attachSessionHandlers(inviter)
    try {
      // SessionState.Establishing lumps "trying" and "ringing" together, so to show a real
      // ringing stage we watch the provisional (1xx) responses directly: 180 Ringing (far end
      // alerting) and 183 Session Progress (early media / carrier ringback) flip the UI from
      // "Connecting…" to "Ringing…". Blocked/no-route calls Answer() immediately (straight to
      // Established with no 1xx), so they stay on "Connecting…" → "In call", which is correct.
      await inviter.invite({
        requestDelegate: {
          onProgress: (response) => {
            const code = response?.message?.statusCode
            if (code !== 180 && code !== 183) return
            setCallState((prev) => (prev === 'connecting' ? 'ringing' : prev))
            setStatusText((prev) => (prev === 'Connecting…' ? 'Ringing…' : prev))
          },
        },
      })
    } catch (e: any) {
      setStatusText(e?.message || 'Call failed')
      cleanupSession()
      setCallState('idle')
    }
  }
  placeCallRef.current = placeCall

  // Type-to-dial: while idle, capture digits anywhere in the window so you can start dialing
  // the moment the webphone opens — no need to click into the field first. Keystrokes typed
  // directly in the input are left to the input itself to avoid double entry.
  useEffect(() => {
    if (callState !== 'idle' && callState !== 'ended') return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return // preserve browser/OS shortcuts and paste
      const isDigit = /^[0-9*#+]$/.test(e.key)
      // Flash the matching on-screen key regardless of focus (visual feedback for typing).
      if (isDigit) setActiveKey(e.key)
      // Only mutate the number / swallow the key when NOT typing inside the field itself, so
      // click-to-edit still works and we never double-enter a character.
      const el = e.target as HTMLElement | null
      if (el && el.tagName === 'INPUT') return
      if (isDigit) {
        setDialInput((v) => v + e.key)
        e.preventDefault()
      } else if (e.key === 'Backspace') {
        setDialInput((v) => v.slice(0, -1))
        e.preventDefault()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        placeCallRef.current?.()
      }
    }
    const onKeyUp = () => setActiveKey(null)
    document.addEventListener('keydown', onKey)
    document.addEventListener('keyup', onKeyUp)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('keyup', onKeyUp)
    }
  }, [callState])

  const answer = async () => {
    const session = sessionRef.current
    if (!session || !(session instanceof Invitation)) return
    try {
      await session.accept({ sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } } })
    } catch (e: any) {
      setStatusText(e?.message || 'Failed to answer')
    }
  }

  const hangup = async () => {
    const session = sessionRef.current
    if (!session) return
    try {
      if (session instanceof Invitation && session.state === SessionState.Initial) {
        await session.reject()
      } else if (session.state === SessionState.Established) {
        await session.bye()
      } else if (session instanceof Inviter) {
        await session.cancel()
      } else {
        await (session as any).bye?.()
      }
    } catch { /* noop */ }
    cleanupSession()
    setCallState('idle')
    setStatusText('Ready')
  }

  const toggleMute = () => {
    const session = sessionRef.current
    const sdh: any = session?.sessionDescriptionHandler
    const pc: RTCPeerConnection | undefined = sdh?.peerConnection
    if (!pc) return
    const next = !muted
    pc.getSenders().forEach((sender) => { if (sender.track && sender.track.kind === 'audio') sender.track.enabled = !next })
    setMuted(next)
  }

  const pressKey = (k: string) => setDialInput((v) => v + k)

  const inCall = callState === 'in-call' || callState === 'connecting' || callState === 'ringing'
  const presence =
    regState === 'registered' ? { color: '#4f46e5', label: 'Online' } :
    regState === 'failed' ? { color: '#e5484d', label: 'Offline' } :
    regState === 'registering' ? { color: '#d9a400', label: 'Connecting' } :
    { color: '#c4c3bf', label: 'Offline' }
  const initials = initialsOf(identity.name)
  // Idle status line is only meaningful for transient/error messages — presence is carried
  // by the dot, so "Ready" is hidden to avoid the "Registered / Ready" redundancy.
  const showIdleStatus = callState === 'idle' && Boolean(statusText) && statusText !== 'Ready'
  // Caller/callee display: prefer the resolved name, with the number as a secondary line.
  const remotePrimary = remoteName || remoteId || 'Unknown'
  const remoteSecondary = remoteName && remoteId && remoteName !== remoteId ? remoteId : ''

  return (
    <div className="wp">
      <audio ref={audioRef} autoPlay />
      <div className="wp-header">
        <div className="wp-avatar-sm">
          {initials ? <span className="wp-initials">{initials}</span> : <User size={18} strokeWidth={1.8} />}
          <span className="wp-presence" style={{ background: presence.color }} title={presence.label} />
        </div>
        <div className="wp-id-text">
          <div className="wp-ext">{identity.ext || 'Webphone'}</div>
          <div className="wp-name">{identity.name || presence.label}</div>
        </div>
      </div>

      {showIdleStatus && <div className="wp-status">{statusText}</div>}

      {callState === 'incoming' ? (
        <div className="wp-active">
          <div className="wp-avatar"><User size={30} strokeWidth={1.8} /></div>
          <div className="wp-remote">{remotePrimary}</div>
          {remoteSecondary && <div className="wp-remote-ext">{remoteSecondary}</div>}
          <div className="wp-sub">Incoming call…</div>
          <div className="wp-actions">
            <button className="wp-round wp-call" onClick={answer} title="Answer" aria-label="Answer">
              <Phone size={24} />
            </button>
            <button className="wp-round wp-decline" onClick={hangup} title="Reject" aria-label="Reject">
              <PhoneOff size={24} />
            </button>
          </div>
        </div>
      ) : inCall ? (
        <div className="wp-active">
          <div className="wp-avatar"><User size={30} strokeWidth={1.8} /></div>
          <div className="wp-remote">{remotePrimary}</div>
          {remoteSecondary && <div className="wp-remote-ext">{remoteSecondary}</div>}
          <div className="wp-sub">{statusText}</div>
          <div className="wp-actions">
            <button
              className={`wp-round wp-secondary ${muted ? 'wp-on' : ''}`}
              onClick={toggleMute}
              title={muted ? 'Unmute' : 'Mute'}
              aria-label={muted ? 'Unmute' : 'Mute'}
            >
              {muted ? <MicOff size={22} /> : <Mic size={22} />}
            </button>
            <button className="wp-round wp-decline" onClick={hangup} title="Hang up" aria-label="Hang up">
              <PhoneOff size={24} />
            </button>
          </div>
        </div>
      ) : (
        <div className="wp-dial">
          <div className="wp-field">
            <input
              className="wp-input"
              value={dialInput}
              onChange={(e) => setDialInput(e.target.value.replace(/[^0-9*#+]/g, ''))}
              placeholder="Enter number"
              onKeyDown={(e) => { if (e.key === 'Enter') placeCall() }}
              inputMode="tel"
            />
            {dialInput && (
              <button
                className="wp-backspace"
                onClick={() => setDialInput((v) => v.slice(0, -1))}
                title="Delete"
                aria-label="Delete"
              >
                <Delete size={20} />
              </button>
            )}
          </div>
          <div className="wp-pad">
            {DIAL_KEYS.map(({ k, sub }) => (
              <button
                key={k}
                className={`wp-key ${activeKey === k ? 'wp-key-active' : ''}`}
                onClick={() => pressKey(k)}
              >
                <span className="wp-key-num">{k}</span>
                {sub && <span className="wp-key-sub">{sub}</span>}
              </button>
            ))}
          </div>
          <div className="wp-actions">
            <button
              className="wp-round wp-call"
              onClick={placeCall}
              disabled={regState !== 'registered' || !dialInput}
              title="Call"
              aria-label="Call"
            >
              <Phone size={26} />
            </button>
          </div>
        </div>
      )}

      <style jsx>{`
        .wp { width: 100%; max-width: 324px; min-height: 100vh; margin: 0 auto; display: flex; flex-direction: column; padding: 16px 18px 22px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a1a; }

        /* Identity header: avatar + extension + name + presence dot (industry standard) */
        .wp-header { display: flex; align-items: center; gap: 11px; padding-bottom: 14px; border-bottom: 1px solid #f0efed; margin-bottom: 4px; }
        .wp-avatar-sm { position: relative; flex: 0 0 auto; width: 40px; height: 40px; border-radius: 50%; background: linear-gradient(135deg, #efeefc, #e1defb); color: #4f46e5; display: flex; align-items: center; justify-content: center; }
        .wp-initials { font-size: 15px; font-weight: 700; letter-spacing: 0.02em; }
        .wp-presence { position: absolute; right: -1px; bottom: -1px; width: 11px; height: 11px; border-radius: 50%; border: 2px solid #fff; box-sizing: border-box; }
        .wp-id-text { min-width: 0; }
        .wp-ext { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.2; }
        .wp-name { font-size: 12px; color: #8a8a85; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .wp-status { font-size: 11px; color: #8a8a85; text-align: center; margin: 8px 0 0; min-height: 14px; }

        /* Dialer fills remaining height and centers so there's no dead space at the bottom */
        .wp-dial { flex: 1; display: flex; flex-direction: column; justify-content: center; }

        /* Number field with the backspace tucked inside on the right */
        .wp-field { position: relative; display: flex; align-items: center; margin-bottom: 16px; }
        .wp-input { width: 100%; padding: 8px 42px; font-size: 27px; font-weight: 500; text-align: center; border: none; border-bottom: 1px solid #ededeb; background: transparent; letter-spacing: 1px; color: #1a1a1a; }
        .wp-input:focus { outline: none; border-bottom-color: #4f46e5; }
        .wp-input::placeholder { color: #c4c3bf; font-weight: 400; font-size: 18px; letter-spacing: 0; }
        .wp-backspace { position: absolute; right: 2px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border: none; background: transparent; color: #8a8a85; cursor: pointer; border-radius: 50%; transition: background 0.12s, color 0.12s; }
        .wp-backspace:hover { background: #f2f1ef; color: #4a4a47; }
        .wp-backspace:active { background: #e7e5e1; }

        /* Round iPhone-style keypad */
        .wp-pad { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px 20px; justify-items: center; margin-bottom: 18px; }
        .wp-key { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 58px; height: 58px; border-radius: 50%; border: none; background: #f3f2f0; cursor: pointer; transition: transform 0.08s ease, background 0.12s; user-select: none; }
        .wp-key:hover { background: #ebe9e6; }
        .wp-key:active, .wp-key-active { transform: scale(0.93); background: #e3e1dd; }
        .wp-key-num { font-size: 24px; font-weight: 500; line-height: 1; color: #1a1a1a; }
        .wp-key-sub { font-size: 8.5px; font-weight: 700; letter-spacing: 1.5px; color: #9a9a95; margin-top: 2px; }

        /* Action row + round call/hang-up buttons */
        .wp-actions { display: flex; gap: 32px; justify-content: center; align-items: center; margin-top: 2px; }
        .wp-round { display: inline-flex; align-items: center; justify-content: center; width: 60px; height: 60px; border-radius: 50%; border: none; color: #fff; cursor: pointer; transition: transform 0.08s ease, box-shadow 0.12s, opacity 0.12s, background 0.12s; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12); }
        .wp-round:active { transform: scale(0.94); }
        .wp-round:disabled { opacity: 0.4; cursor: not-allowed; box-shadow: none; }
        .wp-call { background: #4f46e5; }
        .wp-call:hover:not(:disabled) { background: #4338ca; }
        .wp-decline { background: #e5484d; }
        .wp-decline:hover { background: #d33b40; }
        .wp-secondary { background: #f3f2f0; color: #4a4a47; box-shadow: none; border: 1px solid #e7e5e1; }
        .wp-secondary:hover { background: #ebe9e6; }
        .wp-secondary.wp-on { background: #4f46e5; color: #fff; border-color: #4f46e5; }

        /* Incoming / in-call */
        .wp-active { flex: 1; text-align: center; padding: 10px 0 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
        .wp-avatar { width: 72px; height: 72px; border-radius: 50%; background: linear-gradient(135deg, #efeefc, #e1defb); color: #4f46e5; display: flex; align-items: center; justify-content: center; margin-bottom: 14px; }
        .wp-remote { font-size: 22px; font-weight: 600; letter-spacing: -0.01em; word-break: break-all; }
        .wp-remote-ext { font-size: 13px; color: #8a8a85; margin-top: 3px; letter-spacing: 0.5px; }
        .wp-sub { font-size: 12px; color: #8a8a85; margin: 5px 0 22px; }
      `}</style>
    </div>
  )
}
