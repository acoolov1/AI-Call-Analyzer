'use client'

// -----------------------------------------------------------------------------------------
// Trunks page — native Asterisk backend.
//
// Rendered by app/(dashboard)/trunks/page.tsx for accounts whose pbx_platform is 'asterisk'.
// Mirrors the Extensions page layout (and the FreePBX trunk-list look): one table of the
// tenant's trunks. A trunk is either OWNED (scope='tenant', editable here) or a SHARED system
// trunk the tenant is connected to (scope='system', read-only — connect/disconnect only).
// Add/edit uses the exact same dialog as the server-side system trunks (TrunkFormModal).
// -----------------------------------------------------------------------------------------

import { useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import StatusDot from '@/components/StatusDot'
import TrunkFormModal from '@/components/TrunkFormModal'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useAsteriskTrunks,
  useAsteriskTrunkStatuses,
  useCreateAsteriskTrunk,
  useUpdateAsteriskTrunk,
  useDeleteAsteriskTrunk,
  useAvailableSystemTrunks,
  useConnectSystemTrunk,
  useDisconnectSystemTrunk,
} from '@/hooks/use-asterisk-trunks'
import type { AsteriskTrunk, AsteriskTrunkInput, AsteriskTrunkStatus } from '@/lib/asterisk'
import { PenSquare, Trash, Link2, Unlink } from 'lucide-react'

const apiError = (e: unknown, fallback: string): string => {
  const anyErr = e as { response?: { data?: { message?: string; error?: string } } }
  return anyErr?.response?.data?.message || anyErr?.response?.data?.error || fallback
}

const authLabel = (t: AsteriskTrunk) =>
  t.authMode === 'userpass' ? (t.register === 'send' ? 'Register' : 'User/pass') : 'IP'

/** Short status text (inline next to the dot). */
function shortStatus(st?: AsteriskTrunkStatus): string {
  if (!st) return 'Unknown'
  if (st.registration) return st.registration
  return st.online ? 'Reachable' : 'Unreachable'
}

/** Full status (hover), includes qualify RTT when available. */
function statusTitle(st?: AsteriskTrunkStatus): string {
  const label = shortStatus(st)
  return st?.rttMs != null ? `${label} · ${st.rttMs} ms` : label
}

export default function AsteriskTrunksView() {
  const { status } = useSession()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })

  const isPlatformAdmin = isSuperAdmin(currentUser)
  const isAllowed = isPlatformAdmin || hasPermission(myPermissions, 'trunks.view')
  const canEdit = isPlatformAdmin || hasPermission(myPermissions, 'trunks.edit')

  const { data, isLoading, error } = useAsteriskTrunks({ enabled: isAllowed })
  const { data: statuses } = useAsteriskTrunkStatuses({ enabled: isAllowed })

  const createMut = useCreateAsteriskTrunk()
  const updateMut = useUpdateAsteriskTrunk()
  const deleteMut = useDeleteAsteriskTrunk()
  const connectMut = useConnectSystemTrunk()
  const disconnectMut = useDisconnectSystemTrunk()

  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<AsteriskTrunk | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AsteriskTrunk | null>(null)
  const [disconnectTarget, setDisconnectTarget] = useState<AsteriskTrunk | null>(null)
  const [showPicker, setShowPicker] = useState(false)
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null)

  const notify = (type: 'success' | 'error' | 'info', message: string) => setNotification({ type, message })

  const trunks = useMemo(() => {
    const list = data?.trunks || []
    // Own trunks first, then shared system trunks; alphabetical within each group.
    return list.slice().sort((a, b) => {
      const sa = a.scope === 'system' ? 1 : 0
      const sb = b.scope === 'system' ? 1 : 0
      if (sa !== sb) return sa - sb
      return a.name.localeCompare(b.name)
    })
  }, [data])

  const busy = createMut.isPending || updateMut.isPending
  const notConnected = (error as { response?: { status?: number } } | null)?.response?.status === 400

  const openCreate = () => { setEditing(null); setShowModal(true) }
  const openEdit = (t: AsteriskTrunk) => { setEditing(t); setShowModal(true) }

  const handleSave = async (payload: AsteriskTrunkInput) => {
    const res = editing
      ? await updateMut.mutateAsync({ id: editing.id, input: payload })
      : await createMut.mutateAsync(payload)
    setShowModal(false)
    setEditing(null)
    if (res?.warning) notify('info', res.warning)
    else notify('success', editing ? 'Trunk updated.' : 'Trunk created.')
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await deleteMut.mutateAsync(deleteTarget.id)
      setDeleteTarget(null)
      notify('success', 'Trunk deleted.')
    } catch (e) {
      notify('error', apiError(e, 'Failed to delete trunk.'))
    }
  }

  const handleDisconnect = async () => {
    if (!disconnectTarget) return
    try {
      await disconnectMut.mutateAsync(disconnectTarget.id)
      setDisconnectTarget(null)
      notify('success', `Disconnected from ${disconnectTarget.name}.`)
    } catch (e) {
      notify('error', apiError(e, 'Failed to disconnect trunk.'))
    }
  }

  if (status === 'loading' || isUserLoading) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') redirect('/login')
  if (!isAllowed) {
    if (!isPermsLoading) redirect('/home')
    return null
  }

  const errorMsg = error && !notConnected ? apiError(error, 'Failed to load trunks.') : null

  return (
    <DashboardLayout>
      <div className="trunk-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Trunks</h1>
            <p className="page-subtitle">
              {data?.tenant ? `${trunks.length} trunk${trunks.length !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          {canEdit && data?.tenant && (
            <div className="header-actions">
              <button className="ghost-btn" onClick={() => setShowPicker(true)}>
                <Link2 size={15} /> Connect system trunk
              </button>
              <button className="primary-btn" onClick={openCreate}>New</button>
            </div>
          )}
        </div>

        {notification && <div className={`notification ${notification.type}`}>{notification.message}</div>}
        {errorMsg && <div className="notification error">{errorMsg}</div>}
        {notConnected && (
          <div className="notification info">This account is not connected to an Asterisk tenant yet.</div>
        )}

        {isLoading && !data ? (
          <div className="loading-state">Loading trunks...</div>
        ) : data?.tenant && trunks.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No trunks yet.</p>
            <p className="empty-hint">Add a provider trunk, or connect to a shared system trunk on your server.</p>
          </div>
        ) : data?.tenant ? (
          <div className="table-wrap">
            <table className="trunk-table">
              <thead>
                <tr>
                  <th>Trunk</th>
                  <th>Source</th>
                  <th>Type</th>
                  <th>Endpoint</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center', width: 90 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {trunks.map((t) => {
                  const shared = t.scope === 'system'
                  const st = statuses?.[t.id]
                  return (
                    <tr key={t.id}>
                      <td className="trunk-name">{t.name}</td>
                      <td>
                        <span className={`source-badge ${shared ? 'shared' : 'own'}`}>{shared ? 'Shared' : 'Own'}</span>
                      </td>
                      <td className="tech-cell">{authLabel(t)}{t.disabled ? ' · disabled' : ''}</td>
                      <td className="endpoint-cell">{t.sipServer}:{t.sipServerPort} · {t.transport || 'udp'}</td>
                      <td className="status-cell">
                        <StatusDot on={st?.online} label={shortStatus(st)} title={statusTitle(st)} />
                      </td>
                      <td>
                        <div className="actions-cell">
                          {shared ? (
                            canEdit && (
                              <button className="icon-action" title="Disconnect" onClick={() => setDisconnectTarget(t)} disabled={disconnectMut.isPending}>
                                <Unlink size={14} />
                              </button>
                            )
                          ) : canEdit ? (
                            <>
                              <button className="icon-action" title="Edit" onClick={() => openEdit(t)}>
                                <PenSquare size={14} />
                              </button>
                              <button className="icon-action delete" title="Delete" onClick={() => setDeleteTarget(t)}>
                                <Trash size={14} />
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {/* Add / edit own trunk — shared dialog (identical to server-side system trunks) */}
      {showModal && (
        <TrunkFormModal
          trunk={editing}
          titleCreate="New Trunk"
          titleEdit="Edit Trunk"
          busy={busy}
          onSave={handleSave}
          onCancel={() => { setShowModal(false); setEditing(null) }}
        />
      )}

      {/* Connect system trunk picker */}
      {showPicker && (
        <ConnectSystemTrunkPicker
          onClose={() => setShowPicker(false)}
          onConnect={async (trunkId, name) => {
            try {
              await connectMut.mutateAsync(trunkId)
              notify('success', `Connected to ${name}.`)
            } catch (e) {
              notify('error', apiError(e, 'Failed to connect trunk.'))
            }
          }}
          connecting={connectMut.isPending}
        />
      )}

      {/* Delete confirm (own trunk) */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Delete Trunk</h2>
            <p className="modal-body">
              Delete trunk <strong>{deleteTarget.name}</strong>? This removes it from your Asterisk config and cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDeleteTarget(null)} disabled={deleteMut.isPending}>Cancel</button>
              <button className="delete-btn-confirm" onClick={handleDelete} disabled={deleteMut.isPending}>
                {deleteMut.isPending ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Disconnect confirm (shared system trunk) */}
      {disconnectTarget && (
        <div className="modal-overlay" onClick={() => setDisconnectTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">Disconnect Trunk</h2>
            <p className="modal-body">
              Disconnect from shared trunk <strong>{disconnectTarget.name}</strong>? This only removes your access to it; the system trunk itself is not affected.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setDisconnectTarget(null)} disabled={disconnectMut.isPending}>Cancel</button>
              <button className="delete-btn-confirm" onClick={handleDisconnect} disabled={disconnectMut.isPending}>
                {disconnectMut.isPending ? 'Disconnecting...' : 'Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .trunk-container { width: 100%; padding: 18px 32px 32px; font-family: inherit; }
        .page-header { margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
        .page-title { font-size: 17px; font-weight: 600; color: #2f2f2f; margin-bottom: 4px; letter-spacing: -0.2px; }
        .page-subtitle { color: #787774; font-size: 13px; }
        .header-actions { display: flex; gap: 10px; flex-shrink: 0; }

        .notification { padding: 10px 16px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
        .notification.success { background: #dbf5e0; color: #1a7f37; border: 1px solid #a3d9b1; }
        .notification.error { background: #fce8e6; color: #c0362c; border: 1px solid #f0b8b4; }
        .notification.info { background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; }

        .loading-state { text-align: center; padding: 48px 0; color: #787774; font-size: 14px; }
        .empty-state { text-align: center; padding: 48px 0; color: #787774; }
        .empty-state p { margin: 0 0 6px; font-size: 14px; }
        .empty-hint { font-size: 13px; color: #a5a5a0; }

        .table-wrap { background: #fff; border: 1px solid #e9e9e7; border-radius: 8px; overflow: auto; }
        .trunk-table { width: 100%; border-collapse: collapse; font-size: 13px; font-family: inherit; }
        .trunk-table th { text-align: left; padding: 10px 14px; font-weight: 600; color: #787774; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e9e9e7; background: #fafaf9; white-space: nowrap; }
        .trunk-table td { padding: 10px 14px; border-bottom: 1px solid #f1f1ef; color: #37352f; }
        .trunk-table tbody tr:last-child td { border-bottom: none; }
        .trunk-table tbody tr:hover { background: #fafaf9; }
        .trunk-name { font-weight: 600; }
        .tech-cell { font-size: 12px; white-space: nowrap; }
        .endpoint-cell { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #6b7280; white-space: nowrap; }
        .status-cell { white-space: nowrap; }

        .source-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 3px; font-size: 12px; line-height: 1.4; }
        .source-badge.own { background-color: var(--app-accent-soft-bg); color: var(--app-accent-hover); }
        .source-badge.shared { background-color: rgba(55, 53, 47, 0.09); color: #787774; }

        .actions-cell { display: flex; align-items: center; justify-content: center; gap: 1px; }
        .icon-action { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; border: none; background: none; color: #5f5e59; cursor: pointer; transition: background 0.15s, color 0.15s; }
        .icon-action:hover:not(:disabled) { background: var(--app-accent-soft-bg); color: var(--app-accent); }
        .icon-action.delete:hover:not(:disabled) { background: #fce8e6; color: #c0362c; }
        .icon-action:disabled { opacity: 0.35; cursor: not-allowed; }

        .ghost-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover:not(:disabled) { background: #f7f6f3; }
        .ghost-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .primary-btn { padding: 8px 18px; background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .primary-btn:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }

        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 480px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-small { width: 400px; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 20px; }
        .modal-body { font-size: 14px; color: #37352f; line-height: 1.6; margin: 0 0 20px; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
        .delete-btn-confirm { padding: 8px 18px; background: #c0362c; color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; }
        .delete-btn-confirm:hover:not(:disabled) { background: #a22e25; }
        .delete-btn-confirm:disabled { opacity: 0.6; cursor: not-allowed; }
      `}</style>
    </DashboardLayout>
  )
}

/**
 * Picker listing the box's system trunks the tenant can connect to. Only mounted when open,
 * so it lazily fetches the available list.
 */
function ConnectSystemTrunkPicker({
  onClose,
  onConnect,
  connecting,
}: {
  onClose: () => void
  onConnect: (trunkId: string, name: string) => Promise<void>
  connecting: boolean
}) {
  const { data, isLoading, error } = useAvailableSystemTrunks({ enabled: true })
  const available = data?.trunks || []

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">Connect a system trunk</h2>
        <p className="modal-body">
          Shared SIP provider lines configured on your server. Connecting grants your tenant access to use them.
        </p>

        {isLoading ? (
          <div className="pick-muted">Loading…</div>
        ) : error ? (
          <div className="pick-err">{apiError(error, 'Failed to load system trunks.')}</div>
        ) : available.length === 0 ? (
          <div className="pick-muted">No system trunks are configured on your server.</div>
        ) : (
          <div className="pick-list">
            {available.map((t) => (
              <div key={t.id} className="pick-row">
                <div className="pick-info">
                  <span className="pick-name">{t.name}</span>
                  <span className="pick-endpoint">{t.sipServer}:{t.sipServerPort} · {t.transport || 'udp'} · {authLabel(t)}</span>
                </div>
                {t.connected ? (
                  <span className="pick-connected">Connected</span>
                ) : (
                  <button className="pick-connect" onClick={() => onConnect(t.id, t.name)} disabled={connecting}>
                    Connect
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button className="ghost-btn" onClick={onClose}>Close</button>
        </div>
      </div>

      <style jsx>{`
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 1000; }
        .modal { background: #fff; border-radius: 8px; padding: 28px 32px; width: 520px; max-width: 92vw; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(0,0,0,0.18); font-family: inherit; }
        .modal-title { font-size: 16px; font-weight: 600; color: #37352f; margin: 0 0 12px; }
        .modal-body { font-size: 13px; color: #787774; line-height: 1.6; margin: 0 0 16px; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px; }
        .pick-muted { color: #9ca3af; font-size: 13px; padding: 8px 0; }
        .pick-err { color: #c0362c; font-size: 13px; padding: 8px 0; }
        .pick-list { display: flex; flex-direction: column; border: 1px solid #efeeec; border-radius: 8px; overflow: hidden; }
        .pick-row { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid #f4f3f1; }
        .pick-row:last-child { border-bottom: none; }
        .pick-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
        .pick-name { font-weight: 600; font-size: 13px; color: #37352f; }
        .pick-endpoint { font-size: 12px; color: #9ca3af; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pick-connected { font-size: 12px; color: #787774; white-space: nowrap; }
        .pick-connect { padding: 6px 14px; background: var(--app-accent, #4f46e5); color: #fff; border: none; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; font-family: inherit; }
        .pick-connect:hover:not(:disabled) { background: var(--app-accent-hover, #4338ca); }
        .pick-connect:disabled { opacity: 0.6; cursor: not-allowed; }
        .ghost-btn { padding: 8px 16px; border: 1px solid #d7d5d1; background: #fff; border-radius: 7px; font-size: 13px; cursor: pointer; color: #37352f; white-space: nowrap; font-family: inherit; }
        .ghost-btn:hover { background: #f7f6f3; }
      `}</style>
    </div>
  )
}
