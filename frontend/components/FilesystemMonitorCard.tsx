'use client'

import { useState } from 'react'
import css from 'styled-jsx/css'
import {
  FolderTree,
  Folder,
  FolderOpen,
  File as FileIcon,
  ChevronRight,
  HardDrive,
  Package,
  Code2,
  Clock,
  Layers,
} from 'lucide-react'
import {
  useFilesystemMetrics,
  useDirectoryListing,
  type FsEntry,
} from '@/hooks/use-filesystem'

const formatBytes = (bytes: number | null | undefined) => {
  if (bytes == null) return '—'
  if (bytes === 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const timeAgo = (iso: string | null) => {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}

function DirEntry({ entry, depth }: { entry: FsEntry; depth: number }) {
  const [open, setOpen] = useState(false)
  const { data: listing, isLoading } = useDirectoryListing(open ? entry.path : null)

  const indent = 12 + depth * 18

  if (!entry.isDir) {
    return (
      <div className="row file" style={{ paddingLeft: indent + 22 }}>
        <FileIcon size={14} className="f-icon" />
        <span className="f-name">{entry.name}</span>
        {entry.isSymlink && <span className="sym">link</span>}
        <span className="f-meta">{formatBytes(entry.sizeBytes)}</span>
        <span className="f-meta f-time">{timeAgo(entry.modified)}</span>
      </div>
    )
  }

  return (
    <div className="dir">
      <button type="button" className={`row dir-row ${open ? 'open' : ''}`} style={{ paddingLeft: indent }} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} className="chev" />
        {open ? <FolderOpen size={14} className="d-icon" /> : <Folder size={14} className="d-icon" />}
        <span className="f-name dir-name">{entry.name}</span>
        {entry.heavy && <span className="heavy">heavy</span>}
        {entry.isSymlink && <span className="sym">link</span>}
        <span className="f-meta">{entry.childCount != null ? `${entry.childCount} items` : ''}</span>
        <span className="f-meta f-time">{timeAgo(entry.modified)}</span>
      </button>
      {open && (
        <div className="children">
          {isLoading ? (
            <div className="muted" style={{ paddingLeft: indent + 22 }}>
              Loading…
            </div>
          ) : (
            listing?.entries.map((child) => <DirEntry key={child.path} entry={child} depth={depth + 1} />)
          )}
        </div>
      )}

      <style jsx>{`
        .row {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          padding-top: 6px;
          padding-bottom: 6px;
          padding-right: 12px;
          font-size: 13px;
          color: #37352f;
          border: none;
          background: transparent;
          text-align: left;
          cursor: default;
        }
        .dir-row {
          cursor: pointer;
        }
        .dir-row:hover {
          background: #fafaf8;
        }
        .file:hover {
          background: #fcfcfb;
        }
        .chev {
          color: #9b9a97;
          transition: transform 0.15s ease;
          flex-shrink: 0;
        }
        .dir-row.open .chev {
          transform: rotate(90deg);
        }
        .d-icon {
          color: #d9a93a;
          flex-shrink: 0;
        }
        .f-icon {
          color: #9b9a97;
          flex-shrink: 0;
        }
        .f-name {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .dir-name {
          font-weight: 500;
        }
        .f-meta {
          font-size: 11px;
          color: #9b9a97;
          white-space: nowrap;
        }
        .f-meta:not(.f-time) {
          margin-left: auto;
        }
        .f-time {
          min-width: 64px;
          text-align: right;
        }
        .heavy {
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.3px;
          text-transform: uppercase;
          color: #92400e;
          background: #fef3c7;
          padding: 1px 5px;
          border-radius: 3px;
        }
        .sym {
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.3px;
          text-transform: uppercase;
          color: #2563eb;
          background: #eef6ff;
          padding: 1px 5px;
          border-radius: 3px;
        }
        .muted {
          font-size: 12px;
          color: #9b9a97;
          padding: 6px 0;
        }
      `}</style>
    </div>
  )
}

export default function FilesystemMonitorCard() {
  const { data: fs, isLoading, error } = useFilesystemMetrics()
  const root = useDirectoryListing('.')

  if (isLoading) {
    return (
      <div className="fs-card">
        <div className="fs-header">
          <FolderTree size={20} />
          <h2 className="fs-title">Filesystem</h2>
        </div>
        <div className="fs-content muted">Loading filesystem metrics…</div>
        <style jsx>{cardStyles}</style>
      </div>
    )
  }

  if (error || !fs) {
    return (
      <div className="fs-card">
        <div className="fs-header">
          <FolderTree size={20} />
          <h2 className="fs-title">Filesystem</h2>
        </div>
        <div className="fs-content err">Failed to load filesystem metrics.</div>
        <style jsx>{cardStyles}</style>
      </div>
    )
  }

  const tiles = [
    { icon: <Layers size={15} />, label: 'Total footprint', value: formatBytes(fs.totalBytes), hint: `${fs.fileCount.toLocaleString()} source files · ${fs.dirCount.toLocaleString()} folders` },
    { icon: <Code2 size={15} />, label: 'Source (app code)', value: formatBytes(fs.sourceBytes), hint: 'excludes node_modules/.next/.git' },
    { icon: <Package size={15} />, label: 'Dependencies & build', value: formatBytes(fs.dependencyBytes), hint: 'node_modules, .next, .git' },
    { icon: <HardDrive size={15} />, label: 'Disk free', value: formatBytes(fs.disk.availBytes), hint: `${fs.disk.percentUsed}% of volume used` },
  ]

  return (
    <div className="fs-card">
      <div className="fs-header">
        <FolderTree size={20} />
        <h2 className="fs-title">Filesystem</h2>
        <span className="fs-root">{fs.root}</span>
      </div>

      <div className="fs-content">
        {/* Footprint tiles */}
        <div className="tiles">
          {tiles.map((t, i) => (
            <div key={i} className="tile">
              <div className="tile-label">
                {t.icon}
                <span>{t.label}</span>
              </div>
              <div className="tile-value">{t.value}</div>
              <div className="tile-hint">{t.hint}</div>
            </div>
          ))}
        </div>

        {/* Top-level breakdown */}
        <div className="section">
          <div className="section-title">
            <Folder size={15} />
            <span>Top-level folders</span>
          </div>
          <div className="bars">
            {fs.topLevel.map((t) => {
              const pct = fs.totalBytes > 0 ? (t.sizeBytes / fs.totalBytes) * 100 : 0
              return (
                <div key={t.name} className="bar-row">
                  <span className="bar-name">{t.name}</span>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${Math.max(pct, 1)}%` }} />
                  </div>
                  <span className="bar-size">{formatBytes(t.sizeBytes)}</span>
                </div>
              )
            })}
          </div>
        </div>

        <div className="two-col">
          {/* Largest files */}
          <div className="section">
            <div className="section-title">
              <Layers size={15} />
              <span>Largest files</span>
              <span className="note">dependencies excluded</span>
            </div>
            <div className="list">
              {fs.largestFiles.map((f) => (
                <div key={f.path} className="list-row">
                  <span className="list-path" title={f.path}>
                    {f.path}
                  </span>
                  <span className="list-val">{formatBytes(f.sizeBytes)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Recently modified */}
          <div className="section">
            <div className="section-title">
              <Clock size={15} />
              <span>Recently modified</span>
            </div>
            <div className="list">
              {fs.recentFiles.map((f) => (
                <div key={f.path} className="list-row">
                  <span className="list-path" title={f.path}>
                    {f.path}
                  </span>
                  <span className="list-val">{timeAgo(f.modified)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Browser */}
        <div className="section">
          <div className="section-title">
            <FolderTree size={15} />
            <span>File Browser</span>
            <span className="note">metadata only — no file contents</span>
          </div>
          <div className="browser">
            {root.isLoading ? (
              <div className="muted">Loading…</div>
            ) : root.error ? (
              <div className="err">Unable to load directory.</div>
            ) : (
              root.data?.entries.map((e) => <DirEntry key={e.path} entry={e} depth={0} />)
            )}
          </div>
        </div>
      </div>

      <style jsx>{cardStyles}</style>
    </div>
  )
}

const cardStyles = css`
  .fs-card {
    grid-column: 1 / -1;
    background: #ffffff;
    border: 1px solid #e9e9e7;
    border-radius: 6px;
    overflow: hidden;
  }
  .fs-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px 20px;
    border-bottom: 1px solid #f1f1ef;
    background: #fafafa;
  }
  .fs-title {
    font-size: 14px;
    font-weight: 600;
    color: #37352f;
    margin: 0;
  }
  .fs-root {
    margin-left: auto;
    font-size: 11px;
    color: #9b9a97;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .fs-content {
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
  .tile-label :global(svg) {
    color: #6d5bd0;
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
  .note {
    margin-left: auto;
    font-size: 11px;
    font-weight: 400;
    color: #9b9a97;
    font-style: italic;
  }
  .bars {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .bar-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .bar-name {
    width: 120px;
    font-size: 12px;
    font-weight: 500;
    color: #37352f;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar-track {
    flex: 1;
    height: 16px;
    background: #f1f1ef;
    border-radius: 4px;
    overflow: hidden;
  }
  .bar-fill {
    height: 100%;
    background: var(--app-accent);
    border-radius: 4px;
  }
  .bar-size {
    width: 80px;
    text-align: right;
    font-size: 12px;
    font-weight: 500;
    color: #6b6a66;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
  }
  .two-col .section {
    margin-top: 0;
    padding-top: 0;
    border-top: none;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .list-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 5px 8px;
    border-radius: 4px;
    font-size: 12px;
  }
  .list-row:hover {
    background: #fafaf8;
  }
  .list-path {
    flex: 1;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: #37352f;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .list-val {
    font-size: 11px;
    color: #9b9a97;
    white-space: nowrap;
  }
  .browser {
    border: 1px solid #f1f1ef;
    border-radius: 6px;
    padding: 6px 0;
    max-height: 420px;
    overflow-y: auto;
  }

  @media (max-width: 768px) {
    .two-col {
      grid-template-columns: 1fr;
      gap: 20px;
    }
    .two-col .section:last-child {
      margin-top: 20px;
    }
  }
`
