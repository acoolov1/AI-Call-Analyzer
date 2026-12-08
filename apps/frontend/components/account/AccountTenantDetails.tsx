'use client'

import type { AsteriskServerStatus, AsteriskTenantStatus } from '@wisecall/types'
import { useAsteriskTenant } from '@/hooks/use-asterisk-tenant'

function healthTone(status: AsteriskServerStatus | AsteriskTenantStatus) {
  if (status === 'online' || status === 'active') return 'status-live'
  if (status === 'offline' || status === 'error') return 'status-inactive'
  return 'status-muted'
}

function formatStatus(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1)
}

/** The account's Asterisk tenant. Must sit inside a TenantScopeProvider for the account being viewed. */
export default function AccountTenantDetails() {
  const { data, isLoading } = useAsteriskTenant()
  const tenant = data?.tenant ?? null

  return (
    <>
      {isLoading ? (
        <div className="empty-state">Loading tenant...</div>
      ) : !tenant ? (
        <div className="notice error">
          This account has no Asterisk tenant. Tenants are created with the account when its server is reachable.
        </div>
      ) : (
        <div className="detail-grid">
          <div className="detail-item">
            <span className="field-label">Status</span>
            <span className={`status-badge ${healthTone(tenant.status)}`}>{formatStatus(tenant.status)}</span>
          </div>
          <div className="detail-item">
            <span className="field-label">Tenant code</span>
            <span className="mono">{tenant.tenantCode}</span>
          </div>
          <div className="detail-item">
            <span className="field-label">SIP domain</span>
            <span className="mono">{tenant.domain}</span>
          </div>
          <div className="detail-item">
            <span className="field-label">Context prefix</span>
            <span className="mono">{tenant.contextPrefix}</span>
          </div>
          <div className="detail-item">
            <span className="field-label">Server</span>
            <span className="inline-row">
              {tenant.server?.name || '—'}
              {tenant.server && (
                <span className={`status-badge ${healthTone(tenant.server.status)}`}>{formatStatus(tenant.server.status)}</span>
              )}
            </span>
          </div>
          <div className="detail-item">
            <span className="field-label">Asterisk version</span>
            <span className="mono">{tenant.server?.asteriskVersion || 'unknown'}</span>
          </div>
        </div>
      )}

      <style jsx>{`
        .detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 18px; margin-top: 16px; }
        .detail-item { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: #37352f; }
        .field-label { font-size: 11px; font-weight: 600; color: #787774; text-transform: uppercase; letter-spacing: 0.4px; }
        .mono { font-family: monospace; }
        .inline-row { display: flex; align-items: center; gap: 10px; }
        .status-badge {
          display: inline-flex; align-items: center; width: fit-content; padding: 2px 8px; border-radius: 3px; font-size: 12px; white-space: nowrap;
        }
        .status-live { background: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .status-inactive { background: #fce8e6; color: #c0362c; }
        .status-muted { background: rgba(55,53,47,0.09); color: #37352f; }
        .notice { margin-top: 16px; padding: 10px 16px; border-radius: 8px; font-size: 13px; background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .empty-state { padding: 28px 18px; color: #787774; font-size: 13px; text-align: center; }
      `}</style>
    </>
  )
}
