'use client'

import { useState } from 'react'
import css from 'styled-jsx/css'
import {
  Database,
  Shield,
  Table2,
  ChevronRight,
  KeyRound,
  Link2,
  Server,
  Activity,
  Gauge,
  Lock,
} from 'lucide-react'
import { useDatabaseMetrics, useDatabaseTable } from '@/hooks/use-database'
import type { DatabaseSchema, DatabaseTable } from '@wisecall/types'

const statusClass = (status?: string) => {
  switch (status) {
    case 'healthy':
      return 'status-healthy'
    case 'warning':
      return 'status-warning'
    case 'critical':
      return 'status-critical'
    case 'error':
      return 'status-error'
    default:
      return 'status-unknown'
  }
}

const statusLabel = (status?: string) => {
  switch (status) {
    case 'healthy':
      return 'Healthy'
    case 'warning':
      return 'Warning'
    case 'critical':
      return 'Critical'
    case 'error':
      return 'Error'
    default:
      return 'Unknown'
  }
}

const formatBytes = (bytes: number) => {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function TableRow({ table }: { table: DatabaseTable }) {
  const [open, setOpen] = useState(false)
  const { data: detail, isLoading } = useDatabaseTable(open ? table.schema : null, open ? table.name : null)

  return (
    <div className="tbl">
      <button type="button" className={`tbl-head ${open ? 'open' : ''}`} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} className="chev" />
        <Table2 size={14} className="tbl-icon" />
        <span className="tbl-name">{table.name}</span>
        <span className="tbl-meta">{table.rows.toLocaleString()} rows</span>
        <span className="tbl-meta">{table.columns} cols</span>
        <span className="tbl-meta tbl-size">{table.sizePretty}</span>
      </button>

      {open && (
        <div className="tbl-body">
          {isLoading ? (
            <div className="muted">Loading columns…</div>
          ) : !detail ? (
            <div className="muted">Unable to load table detail.</div>
          ) : (
            <>
              <table className="cols">
                <thead>
                  <tr>
                    <th>Column</th>
                    <th>Type</th>
                    <th>Nullable</th>
                    <th>Key</th>
                    <th>Default</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.columns.map((c) => (
                    <tr key={c.name}>
                      <td className="mono">{c.name}</td>
                      <td className="mono type">{c.type}</td>
                      <td>{c.nullable ? 'yes' : 'no'}</td>
                      <td className="keys">
                        {c.isPrimaryKey && (
                          <span className="key-badge pk" title="Primary key">
                            <KeyRound size={11} /> PK
                          </span>
                        )}
                        {c.references && (
                          <span className="key-badge fk" title={`References ${c.references}`}>
                            <Link2 size={11} /> FK
                          </span>
                        )}
                      </td>
                      <td className="mono default">{c.default || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {detail.indexes.length > 0 && (
                <div className="idx-wrap">
                  <div className="idx-title">Indexes ({detail.indexes.length})</div>
                  {detail.indexes.map((idx) => (
                    <div key={idx.name} className="idx-row">
                      <span className={`idx-badge ${idx.unique ? 'uniq' : ''}`}>{idx.unique ? 'UNIQUE' : 'INDEX'}</span>
                      <span className="mono idx-name">{idx.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <style jsx>{`
        .tbl {
          border-top: 1px solid #f1f1ef;
        }
        .tbl-head {
          display: flex;
          align-items: center;
          gap: 10px;
          width: 100%;
          padding: 9px 12px 9px 26px;
          background: #ffffff;
          border: none;
          cursor: pointer;
          text-align: left;
          font-size: 13px;
          color: #37352f;
        }
        .tbl-head:hover {
          background: #fafaf8;
        }
        .chev {
          color: #9b9a97;
          transition: transform 0.15s ease;
          flex-shrink: 0;
        }
        .tbl-head.open .chev {
          transform: rotate(90deg);
        }
        .tbl-icon {
          color: #6d5bd0;
          flex-shrink: 0;
        }
        .tbl-name {
          font-weight: 500;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .tbl-meta {
          font-size: 11px;
          color: #9b9a97;
          margin-left: auto;
          white-space: nowrap;
        }
        .tbl-meta + .tbl-meta {
          margin-left: 14px;
        }
        .tbl-size {
          min-width: 64px;
          text-align: right;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .tbl-body {
          padding: 10px 12px 14px 40px;
          background: #fcfcfb;
        }
        .muted {
          font-size: 12px;
          color: #9b9a97;
        }
        .cols {
          width: 100%;
          border-collapse: collapse;
          font-size: 12px;
        }
        .cols th {
          text-align: left;
          padding: 5px 10px;
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          color: #9b9a97;
          border-bottom: 1px solid #e9e9e7;
        }
        .cols td {
          padding: 5px 10px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          vertical-align: top;
        }
        .mono {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .type {
          color: #6b6a66;
        }
        .default {
          color: #9b9a97;
          max-width: 260px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .keys {
          display: flex;
          gap: 6px;
        }
        .key-badge {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 1px 6px;
          border-radius: 4px;
          font-size: 10px;
          font-weight: 600;
        }
        .key-badge.pk {
          background: rgba(109, 91, 208, 0.1);
          color: #6d5bd0;
        }
        .key-badge.fk {
          background: #eef6ff;
          color: #2563eb;
        }
        .idx-wrap {
          margin-top: 12px;
          padding-top: 10px;
          border-top: 1px dashed #e9e9e7;
        }
        .idx-title {
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          color: #9b9a97;
          margin-bottom: 6px;
        }
        .idx-row {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 3px 0;
          font-size: 12px;
        }
        .idx-badge {
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.4px;
          padding: 1px 5px;
          border-radius: 3px;
          background: #f1f1ef;
          color: #787774;
        }
        .idx-badge.uniq {
          background: rgba(16, 185, 129, 0.12);
          color: #047857;
        }
        .idx-name {
          color: #6b6a66;
        }
      `}</style>
    </div>
  )
}

function SchemaBlock({ schema }: { schema: DatabaseSchema }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="schema">
      <button type="button" className={`schema-head ${open ? 'open' : ''}`} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={16} className="chev" />
        <Database size={15} className="schema-icon" />
        <span className="schema-name">{schema.name}</span>
        <span className="schema-meta">{schema.tableCount} tables</span>
        <span className="schema-meta schema-size">{formatBytes(schema.sizeBytes)}</span>
      </button>
      {open && (
        <div className="schema-body">
          {schema.tables.map((t) => (
            <TableRow key={t.name} table={t} />
          ))}
        </div>
      )}
      <style jsx>{`
        .schema {
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          overflow: hidden;
          margin-bottom: 10px;
          background: #ffffff;
        }
        .schema-head {
          display: flex;
          align-items: center;
          gap: 10px;
          width: 100%;
          padding: 12px 14px;
          background: #fafafa;
          border: none;
          cursor: pointer;
          text-align: left;
        }
        .schema-head:hover {
          background: #f3f3f1;
        }
        .chev {
          color: #787774;
          transition: transform 0.15s ease;
          flex-shrink: 0;
        }
        .schema-head.open .chev {
          transform: rotate(90deg);
        }
        .schema-icon {
          color: #6d5bd0;
          flex-shrink: 0;
        }
        .schema-name {
          font-size: 14px;
          font-weight: 600;
          color: #37352f;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .schema-meta {
          font-size: 12px;
          color: #9b9a97;
        }
        .schema-meta:first-of-type {
          margin-left: auto;
        }
        .schema-size {
          min-width: 70px;
          text-align: right;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
      `}</style>
    </div>
  )
}

export default function DatabaseMonitorCard() {
  const { data: db, isLoading, error } = useDatabaseMetrics()

  if (isLoading) {
    return (
      <div className="db-card">
        <div className="db-header">
          <Database size={20} />
          <h2 className="db-title">Database</h2>
        </div>
        <div className="db-content muted">Loading database metrics…</div>
        <style jsx>{cardStyles}</style>
      </div>
    )
  }

  if (error || !db) {
    return (
      <div className="db-card">
        <div className="db-header">
          <Database size={20} />
          <h2 className="db-title">Database</h2>
        </div>
        <div className="db-content err">Failed to load database metrics.</div>
        <style jsx>{cardStyles}</style>
      </div>
    )
  }

  const metricTiles: Array<{ icon: React.ReactNode; label: string; value: string; hint?: string; status?: string }> = [
    {
      icon: <Server size={15} />,
      label: 'Server',
      value: `PostgreSQL ${String(db.server.version).split(' ')[0]}`,
      hint: `up ${db.server.uptimeFormatted}`,
    },
    { icon: <Database size={15} />, label: 'Database size', value: db.server.sizePretty, hint: db.server.name },
    {
      icon: <Activity size={15} />,
      label: 'Connections',
      value: `${db.connections.total} / ${db.connections.max}`,
      hint: `${db.connections.active} active · ${db.connections.idle} idle · ${db.connections.percentUsed}% used`,
      status: db.connections.status,
    },
    {
      icon: <Gauge size={15} />,
      label: 'Cache hit ratio',
      value: `${db.performance.cacheHitRatio}%`,
      hint: 'buffer cache hits',
      status: db.performance.cacheStatus,
    },
    {
      icon: <Activity size={15} />,
      label: 'Transactions',
      value: `${db.performance.commits.toLocaleString()} commits`,
      hint: `${db.performance.rollbacks} rollbacks · ${db.performance.rollbackRatio}% rollback`,
    },
    {
      icon: <Activity size={15} />,
      label: 'Contention',
      value: `${db.performance.deadlocks} deadlocks`,
      hint: `${db.performance.tempFiles} temp files · longest query ${db.performance.longestQuerySeconds}s`,
      status: db.performance.deadlocks > 0 ? 'warning' : 'healthy',
    },
  ]

  const totalTables = db.schemas.reduce((a, s) => a + s.tableCount, 0)

  return (
    <div className="db-card">
      <div className="db-header">
        <Database size={20} />
        <h2 className="db-title">Database</h2>
        <span className={`db-status ${statusClass(db.status)}`}>{statusLabel(db.status)}</span>
      </div>

      <div className="db-content">
        {/* Health tiles */}
        <div className="tiles">
          {metricTiles.map((t, i) => (
            <div key={i} className="tile">
              <div className="tile-label">
                {t.icon}
                <span>{t.label}</span>
                {t.status && <span className={`dot ${statusClass(t.status)}`} />}
              </div>
              <div className="tile-value">{t.value}</div>
              {t.hint && <div className="tile-hint">{t.hint}</div>}
            </div>
          ))}
        </div>

        {/* Security */}
        <div className="section">
          <div className="section-title">
            <Shield size={15} />
            <span>Security</span>
            <span className={`db-status small ${statusClass(db.security.status)}`}>
              {statusLabel(db.security.status)}
            </span>
          </div>
          <div className="sec-grid">
            <div className="sec-item">
              <div className="sec-label">
                <Lock size={13} /> Network exposure
              </div>
              <div className={`sec-value ${db.security.localhostOnly ? 'good' : 'bad'}`}>
                {db.security.localhostOnly ? 'Localhost only' : `Exposed: ${db.security.listenAddresses}`}
              </div>
              <div className="sec-hint">listen_addresses = {db.security.listenAddresses}</div>
            </div>
            <div className="sec-item">
              <div className="sec-label">Non-local connections</div>
              <div className={`sec-value ${db.security.nonLocalConnections.length === 0 ? 'good' : 'bad'}`}>
                {db.security.nonLocalConnections.length === 0
                  ? 'None'
                  : db.security.nonLocalConnections.join(', ')}
              </div>
              <div className="sec-hint">external clients on the DB</div>
            </div>
            <div className="sec-item">
              <div className="sec-label">Superuser roles</div>
              <div className="sec-value">{db.security.superusers.join(', ') || '—'}</div>
              <div className="sec-hint">{db.security.loginRoles} login roles total</div>
            </div>
            <div className="sec-item">
              <div className="sec-label">SSL</div>
              <div className="sec-value">{db.security.ssl ? 'Enabled' : 'Disabled'}</div>
              <div className="sec-hint">
                RLS on {db.security.rlsEnabledTables} tables (app enforces access)
              </div>
            </div>
            <div className="sec-item sec-wide">
              <div className="sec-label">Extensions</div>
              <div className="sec-value">
                {db.security.extensions.map((e) => (
                  <span key={e} className="ext-badge">
                    {e}
                  </span>
                ))}
              </div>
            </div>
          </div>
          {db.security.findings.length > 0 && (
            <div className="findings">
              {db.security.findings.map((f, i) => (
                <div key={i} className="finding">
                  ⚠ {f}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Browser */}
        <div className="section">
          <div className="section-title">
            <Table2 size={15} />
            <span>Database Browser</span>
            <span className="browser-meta">
              {db.schemas.length} schemas · {totalTables} tables
            </span>
          </div>
          <div className="browser">
            {db.schemas.map((s) => (
              <SchemaBlock key={s.name} schema={s} />
            ))}
          </div>
          <div className="browser-note">
            Showing structure, row counts and sizes. Row data is intentionally not shown here (contains customer PII).
          </div>
        </div>
      </div>

      <style jsx>{cardStyles}</style>
    </div>
  )
}

const cardStyles = css`
  .db-card {
    grid-column: 1 / -1;
    background: #ffffff;
    border: 1px solid #e9e9e7;
    border-radius: 6px;
    overflow: hidden;
  }
  .db-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px 20px;
    border-bottom: 1px solid #f1f1ef;
    background: #fafafa;
  }
  .db-title {
    font-size: 14px;
    font-weight: 600;
    color: #37352f;
    margin: 0;
  }
  .db-status {
    margin-left: auto;
    padding: 4px 10px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  .db-status.small {
    margin-left: 8px;
    padding: 2px 8px;
  }
  .db-status.status-healthy {
    background: var(--app-accent-soft-bg);
    color: var(--app-accent-hover);
  }
  .db-status.status-warning {
    background: #fef3c7;
    color: #92400e;
  }
  .db-status.status-critical,
  .db-status.status-error {
    background: #fee2e2;
    color: #991b1b;
  }
  .db-status.status-unknown {
    background: #f3f4f6;
    color: #6b7280;
  }
  .db-content {
    padding: 20px;
  }
  .muted {
    color: #9b9a97;
    font-size: 13px;
  }
  .err {
    color: #dc2626;
    font-size: 13px;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 14px;
  }
  .tile {
    border: 1px solid #f1f1ef;
    border-radius: 6px;
    padding: 12px 14px;
    background: #fcfcfb;
  }
  .tile-label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: #787774;
  }
  .tile-value {
    font-size: 18px;
    font-weight: 600;
    color: #37352f;
    margin-top: 8px;
  }
  .tile-hint {
    font-size: 11px;
    color: #9b9a97;
    margin-top: 3px;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-left: auto;
  }
  .dot.status-healthy {
    background: #10b981;
  }
  .dot.status-warning {
    background: #f59e0b;
  }
  .dot.status-critical,
  .dot.status-error {
    background: #ef4444;
  }
  .dot.status-unknown {
    background: #d1d5db;
  }
  .section {
    margin-top: 24px;
    padding-top: 20px;
    border-top: 1px solid #f1f1ef;
  }
  .section-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: #37352f;
    margin-bottom: 14px;
  }
  .section-title :global(svg) {
    color: #6d5bd0;
  }
  .browser-meta,
  .sec-hint {
    font-size: 11px;
    color: #9b9a97;
  }
  .browser-meta {
    margin-left: auto;
    font-weight: 400;
  }
  .sec-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 14px;
  }
  .sec-item {
    background: #fafaf8;
    border: 1px solid #f1f1ef;
    border-radius: 6px;
    padding: 10px 12px;
  }
  .sec-wide {
    grid-column: 1 / -1;
  }
  .sec-label {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    color: #9b9a97;
    margin-bottom: 6px;
  }
  .sec-value {
    font-size: 13px;
    font-weight: 600;
    color: #37352f;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sec-value.good {
    color: #047857;
  }
  .sec-value.bad {
    color: #b91c1c;
  }
  .sec-hint {
    margin-top: 4px;
  }
  .ext-badge {
    padding: 2px 8px;
    background: #ffffff;
    border: 1px solid #e9e9e7;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 500;
    color: #37352f;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .findings {
    margin-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .finding {
    font-size: 12px;
    color: #92400e;
    background: #fef3c7;
    border-radius: 4px;
    padding: 6px 10px;
  }
  .browser {
    margin-top: 4px;
  }
  .browser-note {
    font-size: 11px;
    color: #9b9a97;
    margin-top: 6px;
    font-style: italic;
  }
`
