'use client'

import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useHealthSnapshots, type HealthSnapshot } from '@/hooks/use-health-snapshots'

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime()
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ago`
}

function StatusBadge({ value, type }: { value: string; type: 'ok' | 'warn' | 'error' }) {
  const cls =
    type === 'ok' ? 'badge-ok' : type === 'warn' ? 'badge-warn' : 'badge-error'
  return <span className={`status-badge ${cls}`}>{value}</span>
}

function PortsList({ ports }: { ports?: string[] }) {
  if (!ports || ports.length === 0) return <span className="muted">—</span>
  if (ports.length <= 5) return <span className="mono-val">{ports.join(', ')}</span>
  return <span className="mono-val" title={ports.join(', ')}>{ports.slice(0, 5).join(', ')} +{ports.length - 5}</span>
}

export default function BulkFreepbxPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'bulk_freepbx.view')
  const { selectAccount } = useAdminUser()

  const { data: snapshots, isLoading, error } = useHealthSnapshots()

  if (status === 'loading' || isUserLoading) {
    return (
      <DashboardLayout>
        <div className="ext-container"><div className="loading-state">Loading...</div></div>
      </DashboardLayout>
    )
  }

  if (!isAllowed && !isPermsLoading) {
    router.replace('/home')
    return null
  }

  const handleAccountClick = (s: HealthSnapshot) => {
    selectAccount(s.account_id, s.account_name)
    router.push('/pbx-system')
  }

  const latestCheck = snapshots?.length
    ? snapshots.reduce((latest, s) =>
        new Date(s.checked_at) > new Date(latest.checked_at) ? s : latest
      ).checked_at
    : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <div className="page-title">Bulk FreePBX</div>
            <div className="page-subtitle">
              Health overview for all FreePBX servers
              {latestCheck && <> &middot; Last checked {timeAgo(latestCheck)}</>}
            </div>
          </div>
        </div>

        {error && (
          <div className="notification error">
            {(error as any)?.response?.data?.error || (error as Error).message || 'Failed to load health snapshots'}
          </div>
        )}

        {isLoading && !snapshots && (
          <div className="loading-state">Loading health snapshots...</div>
        )}

        {snapshots && snapshots.length === 0 && !isLoading && (
          <div className="empty-state">
            <p>No FreePBX servers found</p>
            <span className="empty-hint">Configure SSH credentials in account settings to start monitoring.</span>
          </div>
        )}

        {snapshots && snapshots.length > 0 && (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>FreePBX IP</th>
                  <th>Version</th>
                  <th>CPU</th>
                  <th>Memory</th>
                  <th>Disk</th>
                  <th>Extensions</th>
                  <th>Firewall</th>
                  <th>Fail2ban</th>
                  <th>Open Ports</th>
                  <th>Last Updated</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s: HealthSnapshot) => {
                  const d = s.data
                  const isError = s.status === 'error'

                  return (
                    <tr key={s.account_id} className={isError ? 'row-error' : ''}>
                      <td className="account-cell">
                        <button
                          className="account-link"
                          onClick={() => handleAccountClick(s)}
                          title={`Open PBX System for ${s.account_name}`}
                        >
                          {s.account_name}
                        </button>
                        {!s.freepbx_enabled && <span className="disabled-tag">Disabled</span>}
                        {isError && <div className="error-hint">{s.error_message || 'Check failed'}</div>}
                      </td>
                      <td className="mono-val">{d?.ssh_host || '—'}</td>
                      <td>{d?.freepbxVersion || '—'}</td>
                      <td className="mono-val">{d?.cpu || '—'}</td>
                      <td className="mono-val">{d?.memory || '—'}</td>
                      <td className="mono-val">{d?.disk || '—'}</td>
                      <td className="mono-val">
                        {d?.extensions
                          ? `${d.extensions.online}/${d.extensions.total}`
                          : '—'}
                      </td>
                      <td>
                        {d?.firewallStatus ? (
                          <StatusBadge
                            value={d.firewallStatus}
                            type={d.firewallStatus === 'active' ? 'ok' : 'error'}
                          />
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {d?.fail2banStatus ? (
                          <StatusBadge
                            value={d.fail2banStatus}
                            type={d.fail2banStatus === 'active' ? 'ok' : 'warn'}
                          />
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        <PortsList ports={d?.openPorts} />
                      </td>
                      <td className="muted">{timeAgo(s.checked_at)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <style jsx>{`
        .ext-container {
          width: 100%;
          padding: 18px 32px 32px;
          font-family: inherit;
        }
        .page-header {
          margin-bottom: 24px;
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
        }
        .page-title {
          font-size: 17px;
          font-weight: 600;
          color: #2f2f2f;
          margin-bottom: 4px;
          letter-spacing: -0.2px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
        }
        .notification {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .notification.error {
          background: #fce8e6;
          color: #c0362c;
          border: 1px solid #f0b8b4;
        }
        .loading-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
          font-size: 14px;
        }
        .empty-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
        }
        .empty-state p {
          margin: 0 0 6px;
          font-size: 14px;
        }
        .empty-hint {
          font-size: 13px;
          color: #a5a5a0;
        }
        .table-wrap {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: auto;
        }
        .ext-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        .ext-table th {
          text-align: left;
          padding: 10px 14px;
          font-weight: 600;
          color: #787774;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          border-bottom: 1px solid #e9e9e7;
          background: #fafaf9;
          white-space: nowrap;
        }
        .ext-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          white-space: nowrap;
        }
        .ext-table tbody tr:last-child td {
          border-bottom: none;
        }
        .ext-table tbody tr:hover {
          background: #fafaf9;
        }
        .row-error {
          background: #fef2f2;
        }
        .row-error:hover {
          background: #fde8e8 !important;
        }
        .account-cell {
          min-width: 140px;
        }
        .account-link {
          font-weight: 600;
          color: var(--app-accent, #2563eb);
          background: none;
          border: none;
          padding: 0;
          font-size: inherit;
          font-family: inherit;
          cursor: pointer;
          text-align: left;
        }
        .account-link:hover {
          text-decoration: underline;
        }
        .disabled-tag {
          font-size: 11px;
          color: #a5a5a0;
          margin-left: 6px;
          font-weight: 400;
        }
        .error-hint {
          font-size: 11px;
          color: #c0362c;
          margin-top: 2px;
          max-width: 200px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .mono-val {
          font-variant-numeric: tabular-nums;
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
          font-size: 12px;
        }
        .muted {
          color: #a5a5a0;
        }
        .status-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 400;
          white-space: nowrap;
          line-height: 1.4;
          border: none;
          text-transform: capitalize;
        }
        .badge-ok {
          background-color: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .badge-warn {
          background-color: #fff3e0;
          color: #e65100;
        }
        .badge-error {
          background-color: rgba(235, 87, 87, 0.12);
          color: #d1242f;
        }
      `}</style>
    </DashboardLayout>
  )
}
