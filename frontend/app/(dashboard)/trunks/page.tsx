'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import {
  useTrunksList,
  useEnableTrunk,
  useDisableTrunk,
  type Trunk,
} from '@/hooks/use-trunks'
import { Power, PowerOff } from 'lucide-react'
import AsteriskTrunksView from './AsteriskTrunksView'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'

/**
 * Route entry for the Trunks page. Branches by PBX platform (scope-aware, so a super-admin
 * viewing another account branches on the SELECTED account): native-Asterisk accounts get
 * the Asterisk-backed Trunks view; everyone else keeps the FreePBX view below. Branching at
 * the wrapper means only the chosen view's hooks run.
 */
export default function TrunksPage() {
  const { data: platform, isLoading } = useResolvedPbxPlatform()
  if (isLoading && !platform) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (platform === 'asterisk') {
    return <AsteriskTrunksView />
  }
  return <FreepbxTrunksView />
}

function apiErrorMessage(e: any, fallback = 'Request failed.') {
  const v =
    e?.response?.data?.error ??
    e?.response?.data?.message ??
    e?.message ??
    null
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as any).message === 'string') return (v as any).message
  try {
    return v ? JSON.stringify(v) : fallback
  } catch {
    return fallback
  }
}

function FreepbxTrunksView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'trunks.edit')
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'trunks.view')

  const { data: trunkData, isLoading, error: listError } = useTrunksList()
  const enableMutation = useEnableTrunk()
  const disableMutation = useDisableTrunk()

  const trunks = useMemo(() => {
    const list = trunkData?.trunks || []
    return list.slice().sort((a, b) => Number(a.trunkId) - Number(b.trunkId))
  }, [trunkData])

  const [toggleTarget, setToggleTarget] = useState<Trunk | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  const handleToggle = useCallback(async () => {
    if (!toggleTarget) return
    const mutation = toggleTarget.disabled ? enableMutation : disableMutation
    const action = toggleTarget.disabled ? 'enabled' : 'disabled'
    try {
      await mutation.mutateAsync(toggleTarget.trunkId)
      setToggleTarget(null)
      setNotification({ type: 'success', message: `Trunk ${toggleTarget.channelId} ${action}.` })
    } catch (e: any) {
      setNotification({ type: 'error', message: apiErrorMessage(e, `Failed to ${action.replace(/d$/, '')} trunk.`) })
    }
  }, [toggleTarget, enableMutation, disableMutation])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isAllowed && !isPermsLoading) router.replace('/home')
  }, [status, isUserLoading, isAllowed, isPermsLoading, router])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load trunks.') : null
  const isMutating = enableMutation.isPending || disableMutation.isPending

  return (
    <DashboardLayout>
      <div className="trunk-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Trunks</h1>
            <p className="page-subtitle">
              {trunkData ? `${trunks.length} trunk${trunks.length !== 1 ? 's' : ''}` : ''}
              {trunks.length > 0 && (
                <>
                  {' \u00b7 '}
                  <span className="sub-text-muted">
                    {trunks.filter((t) => !t.disabled).length} enabled
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>
            {notification.message}
          </div>
        )}

        {errorMsg && (
          <div className="notification error">{errorMsg}</div>
        )}

        {isLoading && !trunkData ? (
          <div className="loading-state">Loading trunks...</div>
        ) : trunks.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No trunks found.</p>
            <p className="empty-hint">Check your FreePBX SSH connection in Integration settings.</p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="trunk-table">
                <thead>
                  <tr>
                    <th>Trunk</th>
                    <th>Tech</th>
                    <th>Status</th>
                    <th>Registration</th>
                    <th style={{ textAlign: 'center', width: 90 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {trunks.map((trunk) => {
                    const enabled = !trunk.disabled
                    const reg = trunk.registration || 'N/A'
                    const regClass =
                      reg === 'Registered' ? 'reg-registered' :
                      reg === 'Unregistered' || reg === 'Rejected' ? 'reg-unregistered' :
                      'reg-na'
                    return (
                      <tr key={trunk.trunkId}>
                        <td className="trunk-name">{trunk.channelId}</td>
                        <td className="tech-cell">{trunk.tech.toUpperCase()}</td>
                        <td className="status-cell">
                          <span className={`status-badge ${enabled ? 'status-online' : 'status-offline'}`}>
                            {enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </td>
                        <td className="status-cell">
                          <span className={`reg-badge ${regClass}`}>
                            {reg}
                          </span>
                        </td>
                        <td>
                          <div className="actions-cell">
                            <button
                              className={`icon-action ${enabled ? 'disable' : 'enable'}`}
                              onClick={() => setToggleTarget(trunk)}
                              disabled={isMutating || !canEdit}
                              title={enabled ? 'Disable trunk' : 'Enable trunk'}
                            >
                              {enabled ? <PowerOff size={14} /> : <Power size={14} />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="table-footer-hint">To create or delete trunks, use the FreePBX admin panel.</p>
          </>
        )}
      </div>

      {toggleTarget && (
        <div className="modal-overlay" onClick={() => setToggleTarget(null)}>
          <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">
              {toggleTarget.disabled ? 'Enable' : 'Disable'} Trunk
            </h2>
            <p className="modal-body">
              Are you sure you want to {toggleTarget.disabled ? 'enable' : 'disable'} trunk{' '}
              <strong>{toggleTarget.channelId}</strong>? A config reload will be applied.
            </p>
            <div className="modal-actions">
              <button className="ghost-btn" onClick={() => setToggleTarget(null)}>
                Cancel
              </button>
              <button
                className={toggleTarget.disabled ? 'primary-btn' : 'delete-btn-confirm'}
                onClick={handleToggle}
                disabled={isMutating}
              >
                {isMutating
                  ? (toggleTarget.disabled ? 'Enabling...' : 'Disabling...')
                  : (toggleTarget.disabled ? 'Enable' : 'Disable')}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .trunk-container {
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
        .sub-text-muted {
          font-size: 13px;
          color: #787774;
        }
        .notification {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .notification.success {
          background: #dbf5e0;
          color: #1a7f37;
          border: 1px solid #a3d9b1;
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
        .trunk-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        .trunk-table th {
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
        .trunk-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
        }
        .trunk-table tbody tr:last-child td {
          border-bottom: none;
        }
        .trunk-table tbody tr:hover {
          background: #fafaf9;
        }
        .trunk-name {
          font-weight: 600;
        }
        .tech-cell {
          font-size: 12px;
          white-space: nowrap;
        }
        .status-cell {
          white-space: nowrap;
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
        .status-badge.status-offline {
          background-color: rgba(55, 53, 47, 0.09);
          color: #37352f;
        }
        .reg-badge {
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
        .reg-badge.reg-registered {
          background-color: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .reg-badge.reg-unregistered {
          background: #fce8e6;
          color: #c0362c;
        }
        .reg-badge.reg-na {
          background-color: rgba(55, 53, 47, 0.09);
          color: #787774;
        }
        .actions-cell {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 1px;
        }
        .icon-action {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          border-radius: 7px;
          border: none;
          background: none;
          color: #5f5e59;
          cursor: pointer;
          transition: background 0.15s, color 0.15s;
        }
        .icon-action:hover:not(:disabled) {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
        }
        .icon-action.disable:hover:not(:disabled) {
          background: #fce8e6;
          color: #c0362c;
        }
        .icon-action.enable:hover:not(:disabled) {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
        }
        .icon-action:disabled {
          opacity: 0.35;
          cursor: not-allowed;
        }
        .table-footer-hint {
          font-size: 12px;
          color: #a5a5a0;
          margin-top: 12px;
          text-align: center;
        }

        /* Modal */
        .modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.4);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }
        .modal {
          background: #fff;
          border-radius: 8px;
          padding: 28px 32px;
          width: 480px;
          max-width: 92vw;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
          font-family: inherit;
        }
        .modal-small {
          width: 400px;
        }
        .modal-title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px;
        }
        .modal-body {
          font-size: 14px;
          color: #37352f;
          line-height: 1.6;
          margin: 0 0 20px;
        }
        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 24px;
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
        }
        .ghost-btn:hover:not(:disabled) {
          background: #f7f6f3;
        }
        .ghost-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .primary-btn {
          padding: 8px 18px;
          background: var(--app-accent);
          color: #fff;
          border: none;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          font-family: inherit;
        }
        .primary-btn:hover:not(:disabled) {
          background: var(--app-accent-hover);
        }
        .primary-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .delete-btn-confirm {
          padding: 8px 18px;
          background: #c0362c;
          color: #fff;
          border: none;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          font-family: inherit;
        }
        .delete-btn-confirm:hover:not(:disabled) {
          background: #a22e25;
        }
        .delete-btn-confirm:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
      `}</style>
    </DashboardLayout>
  )
}
