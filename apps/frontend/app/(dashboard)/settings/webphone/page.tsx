'use client'

import { useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { isSuperAdmin } from '@/lib/permissions'
import { useWebphoneGlobalConfig } from '@/hooks/use-asterisk-extensions'

export default function WebphoneSettingsPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isCurrentUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canView = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'webphone_settings.view')

  const { data: configData, isLoading: isConfigLoading, error: configError } = useWebphoneGlobalConfig({ enabled: canView })

  const signalingUrl = useMemo(() => {
    const configured = configData?.signalingWssUrl
    if (configured) return configured
    if (typeof window === 'undefined') return ''
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const path = configData?.wsPath || '/webphone-ws'
    return `${proto}://${window.location.host}${path}`
  }, [configData])

  const isResolvingPageAccess =
    status === 'loading'
    || isCurrentUserLoading
    || (status === 'authenticated' && !currentUser)
    || (!!currentUser && !isSuperAdmin(currentUser) && isPermsLoading)

  if (isResolvingPageAccess) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') { redirect('/login') }
  if (!canView) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const stunUrls = configData?.stunUrls || []

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <h1 className="page-title">Webphone</h1>
          <p className="page-subtitle">
            The in-browser WebRTC softphone runs through a single platform-wide signaling proxy.
            Connection details are derived from the platform infrastructure below and each
            account&apos;s Asterisk tenant &mdash; there is nothing to configure per account here.
          </p>
        </div>

        {/* How enablement works */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Enabling the webphone</div>
          </div>
          <div className="card-hint card-desc">
            The webphone is turned on <strong>per extension</strong>. Enable &quot;Webphone&quot; on a
            user-type extension from the <Link href="/extensions" className="inline-link">Extensions</Link> page;
            that provisions a dedicated WebRTC device for it. The user whose account is attached to
            that extension then launches the dialer from the <strong>webphone button in the top-left</strong>
            of the sidebar. No per-account enablement is required.
          </div>
        </div>

        {/* Global / infrastructure (read-only) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Platform infrastructure</div>
          </div>

          {isConfigLoading ? (
            <p className="card-hint">Loading platform configuration…</p>
          ) : configError ? (
            <p className="card-hint text-error">Failed to load platform webphone configuration.</p>
          ) : (
            <table className="mini-table">
              <tbody>
                <tr>
                  <td className="k">Signaling endpoint</td>
                  <td className="v"><code>{signalingUrl || '—'}</code></td>
                </tr>
                <tr>
                  <td className="k">Signaling path</td>
                  <td className="v"><code>{configData?.wsPath || '—'}</code></td>
                </tr>
                <tr>
                  <td className="k">STUN servers</td>
                  <td className="v">
                    {stunUrls.length > 0
                      ? stunUrls.map((u) => <code key={u} className="stun">{u}</code>)
                      : <span className="muted">Default (stun.l.google.com)</span>}
                  </td>
                </tr>
                <tr>
                  <td className="k">TURN server</td>
                  <td className="v">
                    {configData?.turnConfigured
                      ? <code>{configData.turnUrl}</code>
                      : <span className="muted">Not configured</span>}
                  </td>
                </tr>
                <tr>
                  <td className="k">RTP port range</td>
                  <td className="v"><code>{configData ? `${configData.rtpStart}–${configData.rtpEnd}` : '—'}</code></td>
                </tr>
                {configData?.proxyPublicIp ? (
                  <tr>
                    <td className="k">Proxy public IP</td>
                    <td className="v"><code>{configData.proxyPublicIp}</code></td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          )}

          <div className="card-footer">
            Media connects directly from the browser to the Asterisk server using DTLS-SRTP. The
            signaling proxy (one certificate for all tenants), STUN/TURN servers, and the proxy
            secret are configured via backend environment variables.
          </div>
        </div>
      </div>

      <style jsx>{`
        .settings-container { width: 100%; padding: 20px 32px 40px; }
        .page-header { margin-bottom: 28px; }
        .page-title { font-size: 18px; font-weight: 600; color: #1a1a1a; margin-bottom: 4px; }
        .page-subtitle { color: #787774; font-size: 13px; max-width: 760px; line-height: 1.5; }
        .card { background: #fff; border: 1px solid #e5e4e2; border-radius: 8px; padding: 20px 24px; margin-bottom: 16px; }
        .card-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 4px; flex-wrap: wrap; }
        .card-title { font-size: 14px; font-weight: 600; color: #1a1a1a; }
        .card-hint { font-size: 12px; color: #787774; line-height: 1.6; }
        .card-desc { margin-top: 8px; }
        .inline-link { color: var(--app-accent); text-decoration: none; font-weight: 600; }
        .inline-link:hover { text-decoration: underline; }
        .card-footer { margin-top: 16px; padding-top: 12px; border-top: 1px solid #f0efed; font-size: 12px; color: #787774; line-height: 1.5; }
        .mini-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .mini-table td { padding: 9px 10px; border-bottom: 1px solid #f0efed; color: #37352f; vertical-align: top; }
        .mini-table tr:last-child td { border-bottom: none; }
        .mini-table td.k { width: 200px; color: #787774; font-weight: 600; font-size: 12px; }
        .mini-table td.v code { font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 12px; background: #f5f5f4; padding: 2px 6px; border-radius: 3px; display: inline-block; }
        .mini-table td.v code.stun { margin: 0 6px 4px 0; }
        .muted { color: #a0a0a0; }
        .text-error { color: #b9382c; }
      `}</style>
    </DashboardLayout>
  )
}
