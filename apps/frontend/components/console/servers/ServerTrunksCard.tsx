'use client'

import { useState } from 'react'
import type { AsteriskServer, AsteriskTrunk, AsteriskTrunkInput, AsteriskTrunkStatus } from '@wisecall/types'
import StatusDot from '@/components/ui/StatusDot'
import TrunkFormModal from '@/components/console/trunks/TrunkFormModal'
import {
  useServerTrunks,
  useServerTrunkStatuses,
  useCreateServerTrunk,
  useUpdateServerTrunk,
  useDeleteServerTrunk,
} from '@/hooks/use-asterisk-server-trunks'
import { useServerSectionStatus } from '@/hooks/use-asterisk-section-status'

const errMessage = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

/** Hover text for a trunk's status dot (registration state, or qualify reachability). */
function statusTitle(state?: AsteriskTrunkStatus): string {
  let label: string
  if (state === undefined) label = 'Unknown'
  else if (state.registration) label = state.registration
  else label = state.online ? 'Reachable' : 'Unreachable'
  return state?.rttMs != null ? `${label} · ${state.rttMs} ms` : label
}

/**
 * Per-server system (box-level) Trunks section, nested in the server card under Firewall.
 * Shared SIP provider lines usable by any tenant on the box. Minimal list matching the
 * compact top-of-card styling; add/edit uses the standard wisecall route-style modal.
 * Collapsed by default; only queries the box when expanded.
 */
export default function ServerTrunksCard({ server, canEdit, canDelete }: { server: AsteriskServer; canEdit: boolean; canDelete: boolean }) {
  const [open, setOpen] = useState(false)
  const { data: section } = useServerSectionStatus(server.id)
  const { data, isLoading, error } = useServerTrunks(server.id, { enabled: open })
  const { data: statuses } = useServerTrunkStatuses(server.id, { enabled: open })
  const createMut = useCreateServerTrunk(server.id)
  const updateMut = useUpdateServerTrunk(server.id)
  const deleteMut = useDeleteServerTrunk(server.id)

  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<AsteriskTrunk | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskTrunk | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const trunks = data?.trunks || []
  const busy = createMut.isPending || updateMut.isPending

  const openCreate = () => { setEditing(null); setShowModal(true) }
  const openEdit = (t: AsteriskTrunk) => { setEditing(t); setShowModal(true) }

  const handleSave = async (payload: AsteriskTrunkInput) => {
    if (editing) await updateMut.mutateAsync({ trunkId: editing.id, input: payload })
    else await createMut.mutateAsync(payload)
    setShowModal(false); setEditing(null)
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setActionError(null)
    try {
      await deleteMut.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
    } catch (e) {
      setActionError(errMessage(e, 'Failed to remove trunk.'))
    }
  }

  const authLabel = (t: AsteriskTrunk) =>
    t.authMode === 'userpass' ? (t.register === 'send' ? 'register' : 'userpass') : 'ip'

  // Aggregate dot (over ENABLED trunks): all online = purple, some down = amber, all down = gray.
  const tk = section?.trunks
  const trunkDotState: 'on' | 'warn' | 'off' = tk && tk.state !== 'none' ? tk.state : 'off'
  const trunkDotTitle = tk && tk.enabledTotal > 0 ? `${tk.online}/${tk.enabledTotal} trunks online` : 'no enabled trunks'

  return (
    <div className="tk-sec">
      <div className="tk-head">
        <StatusDot state={trunkDotState} title={trunkDotTitle} />
        <span className="tk-title">Trunks</span>
        {open && (
          <span className="tk-meta">system · shared across tenants{trunks.length ? ` · ${trunks.length}` : ''}</span>
        )}
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div className="tk-body">
          {isLoading ? (
            <div className="muted">Loading trunks…</div>
          ) : error ? (
            <div className="err">{errMessage(error, 'Failed to load system trunks for this box.')}</div>
          ) : (
            <>
              {actionError && <div className="err-line">{actionError}</div>}
              <div className="rows">
                {trunks.length === 0 ? (
                  <div className="muted sm">No system trunks yet.</div>
                ) : (
                  trunks.map((t) => (
                    <div key={t.id} className="row">
                      <StatusDot on={statuses?.[t.id]?.online} title={statusTitle(statuses?.[t.id])} />
                      <span className="mono name">{t.name}</span>
                      <span className="meta">{authLabel(t)}{t.disabled ? ' · disabled' : ''}</span>
                      <span className="endpoint">{t.sipServer}:{t.sipServerPort} · {t.transport || 'udp'}</span>
                      {canEdit && <button className="txt" onClick={() => openEdit(t)} disabled={busy || deleteMut.isPending}>edit</button>}
                      {canDelete && <button className="txt danger" onClick={() => { setActionError(null); setDeleteTarget(t) }} disabled={busy || deleteMut.isPending}>remove</button>}
                    </div>
                  ))
                )}
              </div>

              {canEdit && (
                <div className="add-row">
                  <button className="txt add" onClick={openCreate} disabled={busy}>+ add trunk</button>
                </div>
              )}

              <div className="foot">
                System trunks are shared across all tenants on this box (object name <span className="mono">sys-&lt;name&gt;</span>). Tenants connect to them from their own Trunks page.
              </div>
            </>
          )}
        </div>
      )}

      {/* Add / edit modal — shared route-style dialog (identical to the tenant Trunks page) */}
      {showModal && (
        <TrunkFormModal
          trunk={editing}
          titleCreate="New System Trunk"
          titleEdit="Edit System Trunk"
          busy={busy}
          onSave={handleSave}
          onCancel={() => { setShowModal(false); setEditing(null) }}
        />
      )}

      {/* Delete confirm */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete System Trunk</h2>
            <p className="modal-body">
              Remove system trunk <strong>{deleteTarget.name}</strong> from <strong>{server.name}</strong>. This affects every tenant using it. This cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDeleteTarget(null)} disabled={deleteMut.isPending}>Cancel</button>
              <button className="delete-btn-confirm" onClick={confirmDelete} disabled={deleteMut.isPending}>
                {deleteMut.isPending ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        /* ---- Trunks section: unified with the top-of-card styling ---- */
        .tk-sec { border-top: 1px solid #efeeec; margin-top: 4px; padding-top: 10px; }
        .tk-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
        .tk-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #37352f; }
        .tk-meta { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #6b7280; }
        .link-btn { margin-left: auto; background: none; border: none; color: var(--app-accent, #4f46e5); font-size: 13px; cursor: pointer; padding: 0; font-family: inherit; }
        .link-btn:hover { text-decoration: underline; }
        .tk-body { margin-top: 12px; }
        .muted { color: #9ca3af; font-size: 13px; }
        .muted.sm { padding: 2px 0; }
        .err { color: #c0362c; font-size: 13px; }
        .err-line { color: #c0362c; font-size: 13px; margin-bottom: 10px; }

        .rows { display: flex; flex-direction: column; }
        .row { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 13px; color: #37352f; border-bottom: 1px solid #f4f3f1; }
        .row:last-child { border-bottom: none; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #37352f; }
        .name { font-weight: 500; }
        .meta { font-size: 12px; color: #9ca3af; white-space: nowrap; }
        .endpoint { font-size: 13px; color: #9ca3af; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

        .row .txt:first-of-type { margin-left: auto; }
        .txt { background: none; border: none; padding: 0; font-size: 13px; cursor: pointer; color: #6b7280; white-space: nowrap; font-family: inherit; }
        .txt:hover:not(:disabled) { text-decoration: underline; }
        .txt:disabled { opacity: 0.45; cursor: not-allowed; }
        .txt.danger:hover:not(:disabled) { color: #c0362c; }
        .txt.add { color: var(--app-accent, #4f46e5); }

        .add-row { margin-top: 12px; }
        .foot { margin-top: 16px; font-size: 13px; color: #9ca3af; line-height: 1.5; }

        /* ---- Delete-confirm dialog (add/edit modal lives in TrunkFormModal) ---- */
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 560px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal.modal-small { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { font-size: 14px; color: #37352f; line-height: 1.6; margin: 0 0 20px; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .primary-btn { padding: 8px 18px; background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </div>
  )
}
