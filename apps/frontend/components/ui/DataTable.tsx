import type { ReactNode } from 'react'

export interface DataColumn<T> {
  header: string
  cell: (row: T) => ReactNode
  /** `primary` bolds the cell (the row's identifier); `text` is a truncating text cell; `actions` centers icon buttons. */
  kind?: 'primary' | 'text' | 'actions'
  /** Full text for a truncated `text` cell's tooltip. */
  title?: (row: T) => string
}

/**
 * A console list table. Shows `loadingText` until the first load, then `empty` when there
 * are no rows.
 */
export default function DataTable<T>({
  columns,
  rows,
  rowKey,
  isLoading = false,
  loadingText = 'Loading...',
  empty,
}: {
  columns: DataColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  isLoading?: boolean
  loadingText?: string
  empty: ReactNode
}) {
  return (
    <>
      {isLoading ? (
        <div className="loading-state">{loadingText}</div>
      ) : rows.length === 0 ? (
        empty
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col.header} className={col.kind || ''}>{col.header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={rowKey(row)}>
                  {columns.map((col) => (
                    <td key={col.header} className={col.kind || ''} title={col.title?.(row)}>
                      {col.kind === 'actions' ? <div className="actions">{col.cell(row)}</div> : col.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <style jsx>{`
        .loading-state {
          text-align: center;
          padding: 48px 0;
          color: #787774;
          font-size: 14px;
        }
        .table-wrap {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 8px;
          overflow: auto;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        th {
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
        td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
        }
        tbody tr:last-child td {
          border-bottom: none;
        }
        tbody tr:hover {
          background: #fafaf9;
        }
        td.primary {
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
        }
        td.text {
          font-size: 12px;
          white-space: nowrap;
          max-width: 260px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        th.actions {
          text-align: center;
          width: 110px;
        }
        .actions {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 1px;
        }
      `}</style>
    </>
  )
}
