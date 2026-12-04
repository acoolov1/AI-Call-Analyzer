'use client'

import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAsteriskTenant } from '@/hooks/use-asterisk-tenant'
import type { AsteriskServerStatus, AsteriskTenantStatus } from '@/lib/asterisk'
import { Server, Settings, Link2, ServerCog } from 'lucide-react'

function StatusBadge({ status }: { status: AsteriskServerStatus | AsteriskTenantStatus }) {
  const map: Record<string, { label: string; color: string; bg: string }> = {
    online: { label: 'Online', color: '#15803d', bg: '#dcfce7' },
    active: { label: 'Active', color: '#15803d', bg: '#dcfce7' },
    degraded: { label: 'Degraded', color: '#b45309', bg: '#fef3c7' },
    provisioning: { label: 'Provisioning', color: '#1d4ed8', bg: '#dbeafe' },
    offline: { label: 'Offline', color: '#b91c1c', bg: '#fee2e2' },
    error: { label: 'Error', color: '#b91c1c', bg: '#fee2e2' },
    disabled: { label: 'Disabled', color: '#6b7280', bg: '#f3f4f6' },
    new: { label: 'New', color: '#6b7280', bg: '#f3f4f6' },
  }
  const s = map[status] || map.new
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '2px 10px',
        borderRadius: 9999,
        fontSize: 12,
        fontWeight: 600,
        color: s.color,
        background: s.bg,
      }}
    >
      {s.label}
    </span>
  )
}

export default function AsteriskIntegrationPage() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const superAdmin = isSuperAdmin(currentUser)
  const canManageServers = superAdmin || hasPermission(myPermissions, 'asterisk_servers.manage')

  const { data: tenantCtx, isLoading: isTenantLoading, error: tenantError } = useAsteriskTenant()
  const tenant = tenantCtx?.tenant ?? null
  const pbxPlatform = tenantCtx?.pbxPlatform ?? 'freepbx'
  const needsProvision = !tenant && pbxPlatform === 'asterisk'

  if (status === 'loading' || isUserLoading || isTenantLoading) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!superAdmin && !hasPermission(myPermissions, 'asterisk_integration.view')) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const notConfigured =
    (tenantError as { response?: { status?: number } } | null)?.response?.status === 400

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Asterisk Integration</h1>
            <p className="page-subtitle">
              The PBX platform (FreePBX or Wisecall Asterisk) is chosen when the account is created.
              Wisecall Asterisk accounts are served by a tenant on a multi-tenant Asterisk server.
            </p>
          </div>
          {canManageServers && (
            <div className="header-actions">
              <Link href="/settings/asterisk/servers" className="ghost-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Settings size={16} /> Manage Servers
              </Link>
            </div>
          )}
        </div>

        <div className="settings-content">
          {notConfigured && (
            <div className="settings-message info">
              The Asterisk database is not configured yet. Set <code>ASTERISK_DATABASE_URL</code> and run
              <code> npm run setup-asterisk-db</code> on the backend to enable this integration.
            </div>
          )}

          {tenant ? (
            <div className="settings-section">
              <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Link2 size={18} /> Tenant Connection
              </h2>
              <div className="settings-grid" style={{ gap: 16 }}>
                <div>
                  <div className="setting-label">Status</div>
                  <StatusBadge status={tenant.status} />
                </div>
                <div>
                  <div className="setting-label">Tenant Domain</div>
                  <div style={{ fontFamily: 'monospace' }}>{tenant.domain}</div>
                </div>
                <div>
                  <div className="setting-label">Tenant Code</div>
                  <div style={{ fontFamily: 'monospace' }}>{tenant.tenantCode}</div>
                </div>
                <div>
                  <div className="setting-label">Context Prefix</div>
                  <div style={{ fontFamily: 'monospace' }}>{tenant.contextPrefix}</div>
                </div>
                <div>
                  <div className="setting-label">Tenant ID Tag</div>
                  <div style={{ fontFamily: 'monospace' }}>{tenant.tenantIdTag}</div>
                </div>
                <div>
                  <div className="setting-label">Server</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Server size={14} />
                    {tenant.server?.name || '—'}
                    {tenant.server && <StatusBadge status={tenant.server.status} />}
                  </div>
                </div>
                <div>
                  <div className="setting-label">Asterisk Version</div>
                  <div style={{ fontFamily: 'monospace' }}>{tenant.server?.asteriskVersion || 'unknown'}</div>
                </div>
              </div>
            </div>
          ) : needsProvision ? (
            <div className="settings-section">
              <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Link2 size={18} /> Tenant Missing
              </h2>
              <div className="settings-message error">
                This account is set to <strong>Wisecall Asterisk</strong> but has no tenant. Tenants are
                created automatically when an Asterisk account is created (and only if the target server is
                reachable), so this is an unexpected state. Please recreate the account, or contact support.
              </div>
            </div>
          ) : (
            <div className="settings-section">
              <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ServerCog size={18} /> FreePBX Account
              </h2>
              <p className="page-subtitle" style={{ marginTop: 0 }}>
                This is a <strong>FreePBX</strong> account, so the Wisecall Asterisk integration is not used here.
                Manage its PBX from the <Link href="/settings/freepbx">FreePBX Integration</Link> page.
                The platform is selected when the account is created.
              </p>
            </div>
          )}
        </div>
      </div>

      <style jsx>{`
        .settings-container { width: 100%; padding: 18px 32px 32px; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; line-height: 1.5; }
        .header-actions { display: flex; gap: 12px; flex-wrap: wrap; }
        .settings-message { padding: 12px 16px; border-radius: 8px; font-size: 14px; margin-bottom: 24px; border: 1px solid; }
        .settings-message.success { background: #d4edda; border-color: #c3e6cb; color: #155724; }
        .settings-message.error { background: #f8d7da; border-color: #f5c6cb; color: #721c24; }
        .settings-message.info { background: #d1ecf1; border-color: #bee5eb; color: #0c5460; }
        .settings-message code { background: rgba(0,0,0,0.06); padding: 1px 5px; border-radius: 3px; font-family: monospace; font-size: 12px; }
        .settings-section { background: #ffffff; border: 1px solid #e9e9e7; border-radius: 6px; padding: 24px; margin-bottom: 24px; }
        .section-title { font-size: 15px; font-weight: 600; color: #2f2f2f; margin-bottom: 16px; }
        .settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-top: 12px; }
        .setting-label { font-size: 11px; font-weight: 600; color: #787774; margin-bottom: 6px; letter-spacing: 0.4px; text-transform: uppercase; }
        .select-input { width: 100%; padding: 10px 12px; border: 1px solid #e1e0dd; border-radius: 6px; font-size: 14px; }
        .select-input:focus { outline: none; border-color: #a1a09c; box-shadow: 0 0 0 1px #d6d5d2; }
        .primary-btn { background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 6px; padding: 12px 20px; font-size: 14px; cursor: pointer; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn { padding: 10px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 6px; font-size: 14px; color: #37352f; cursor: pointer; text-align: center; text-decoration: none; }
        .ghost-btn:hover { background: #fcfcfb; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .info-card { padding: 16px; background-color: #f8f9fa; border-radius: 8px; border: 1px solid #dee2e6; }
      `}</style>
    </DashboardLayout>
  )
}
