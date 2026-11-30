'use client'

import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { usePbxSystem } from '@/hooks/use-pbx-monitor'
import { Cpu, HardDrive, MemoryStick, Activity, Phone, RefreshCw, Server, Clock } from 'lucide-react'

export default function PbxSystemPage() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { selectedUserId } = useAdminUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'pbx_system.view')
  const queryClient = useQueryClient()

  const { data, isLoading, error, isFetching } = usePbxSystem()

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

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ['pbx-system'] })
  }

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <div className="page-title">PBX System</div>
            <div className="page-subtitle">Live system metrics from the FreePBX server</div>
          </div>
          <div className="header-actions">
            <button
              className="ghost-btn"
              onClick={handleRefresh}
              disabled={isFetching}
            >
              <RefreshCw size={14} className={isFetching ? 'spin' : ''} />
              <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="notification error">
            {(error as any)?.response?.data?.error || (error as Error).message || 'Failed to load system info'}
          </div>
        )}

        {isLoading && !data && (
          <div className="loading-state">Connecting to PBX and fetching system metrics...</div>
        )}

        {data && (
          <>
            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-icon"><Cpu size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">CPU Usage</div>
                  <div className="metric-value">{data.cpu}</div>
                </div>
              </div>

              <div className="metric-card">
                <div className="metric-icon"><MemoryStick size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">Memory</div>
                  <div className="metric-value">{data.memory}</div>
                </div>
              </div>

              <div className="metric-card">
                <div className="metric-icon"><HardDrive size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">Disk</div>
                  <div className="metric-value">{data.disk}</div>
                </div>
              </div>

              <div className="metric-card">
                <div className="metric-icon"><Activity size={20} /></div>
                <div className="metric-body">
                  <div className="metric-label">Load Average</div>
                  <div className="metric-value">{data.loadAverage}</div>
                </div>
              </div>
            </div>

            <div className="section-divider"><span>Asterisk</span></div>

            <div className="info-grid">
              <div className="info-item">
                <div className="info-label">Asterisk Version</div>
                <div className="info-value">{data.asteriskVersion}</div>
              </div>
              <div className="info-item">
                <div className="info-label">FreePBX Version</div>
                <div className="info-value">{data.freepbxVersion}</div>
              </div>
              <div className="info-item">
                <div className="info-label">System Uptime</div>
                <div className="info-value">{data.systemUptime}</div>
              </div>
              <div className="info-item">
                <div className="info-label">Last Reload</div>
                <div className="info-value">{data.lastReload}</div>
              </div>
            </div>

            <div className="section-divider"><span>Telephony</span></div>

            <div className="table-wrap">
              <table className="ext-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Extensions</td>
                    <td>
                      <span className="status-badge status-online">{data.extensions.online} online</span>
                      {' '}
                      <span className="ext-total">/ {data.extensions.total} total</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Active Channels</td>
                    <td className="mono-val">{data.activeChannels}</td>
                  </tr>
                  <tr>
                    <td>Active Calls</td>
                    <td className="mono-val">{data.activeCalls}</td>
                  </tr>
                  <tr>
                    <td>Interactions Processed</td>
                    <td className="mono-val">{data.callsProcessed.toLocaleString()}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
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
        .header-actions {
          display: flex;
          gap: 10px;
          flex-shrink: 0;
        }
        .ghost-btn {
          padding: 8px 16px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 13px;
          cursor: pointer;
          color: #37352f;
          white-space: nowrap;
          font-family: inherit;
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .ghost-btn:hover:not(:disabled) {
          background: #f7f6f3;
        }
        .ghost-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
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

        /* Metric cards */
        .metrics-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 14px;
          margin-bottom: 8px;
        }
        @media (max-width: 900px) {
          .metrics-grid { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 520px) {
          .metrics-grid { grid-template-columns: 1fr; }
        }
        .metric-card {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 18px 20px;
          display: flex;
          align-items: center;
          gap: 14px;
        }
        .metric-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border-radius: 8px;
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
          flex-shrink: 0;
        }
        .metric-body {
          min-width: 0;
        }
        .metric-label {
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          margin-bottom: 2px;
        }
        .metric-value {
          font-size: 18px;
          font-weight: 600;
          color: #37352f;
          font-variant-numeric: tabular-nums;
          letter-spacing: -0.3px;
        }

        /* Section divider */
        .section-divider {
          display: flex;
          align-items: center;
          gap: 12px;
          margin: 20px 0 16px;
          color: #787774;
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .section-divider::before,
        .section-divider::after {
          content: '';
          flex: 1;
          height: 1px;
          background: #e9e9e7;
        }

        /* Info grid */
        .info-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 12px;
          margin-bottom: 8px;
        }
        @media (max-width: 600px) {
          .info-grid { grid-template-columns: 1fr; }
        }
        .info-item {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          padding: 14px 18px;
        }
        .info-label {
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.3px;
          margin-bottom: 4px;
        }
        .info-value {
          font-size: 13px;
          color: #37352f;
          word-break: break-word;
        }

        /* Table */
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
        }
        .ext-table tbody tr:last-child td {
          border-bottom: none;
        }
        .ext-table tbody tr:hover {
          background: #fafaf9;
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
        }
        .status-badge.status-online {
          background-color: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .ext-total {
          font-size: 12px;
          color: #787774;
        }
        .mono-val {
          font-variant-numeric: tabular-nums;
          font-weight: 500;
        }

        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        :global(.spin) {
          animation: spin 1s linear infinite;
        }
      `}</style>
    </DashboardLayout>
  )
}
