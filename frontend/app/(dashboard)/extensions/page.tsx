'use client'

import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { isSuperAdmin } from '@/lib/permissions'
import {
  useExtensionsList,
  useCreateExtension,
  useUpdateExtension,
  useDeleteExtension,
  type Extension,
  type ExtensionOverview,
} from '@/hooks/use-extensions'
import {
  useUpsertProvision,
  useDeleteProvision,
  DEFAULT_LINE_KEYS,
  type LineKeyConfig,
} from '@/hooks/use-yealink-provisions'
import apiClient from '@/lib/api-client'
import { buildApiUrl } from '@/lib/api-helpers'
import { Eye, EyeOff, PenSquare, Download, Trash } from 'lucide-react'

function generateRandomSecret(length = 24) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const arr = new Uint8Array(length)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => chars[b % chars.length]).join('')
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

function formatMac(raw: string) {
  const hex = raw.replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 12)
  const parts = hex.match(/.{1,2}/g)
  return parts ? parts.join(':') : hex
}

function autoFormatMac(input: string) {
  const hex = input.replace(/[^0-9a-fA-F]/g, '').slice(0, 12)
  const parts = hex.match(/.{1,2}/g)
  return parts ? parts.join(':') : hex
}

function formatIps(ips: string[]) {
  const list = (ips || []).filter(Boolean)
  if (list.length === 0) return ''
  if (list.length <= 2) return list.join(', ')
  return `${list.slice(0, 2).join(', ')} +${list.length - 2}`
}

function formatProvision(lp: any) {
  if (!lp?.createdAt) return ''
  try {
    const d = new Date(lp.createdAt)
    const t = Number.isFinite(d.getTime()) ? d.toLocaleString() : String(lp.createdAt)
    const s = String(lp.status || '').replace(/_/g, ' ')
    return s ? `${t} (${s})` : t
  } catch {
    return String(lp.createdAt)
  }
}

interface ExtForm {
  extensionId: string
  name: string
  outboundCid: string
  secret: string
  vmEnable: boolean
  vmPassword: string
  macAddress: string
  lineKeys: LineKeyConfig[]
}

export default function ExtensionsPage() {
  const { status } = useSession()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const { selectedUserId } = useAdminUser()
  const isAllowed = useMemo(() => isSuperAdmin(currentUser), [currentUser])

  const { data: extData, isLoading, error: listError } = useExtensionsList()
  const createMutation = useCreateExtension()
  const updateMutation = useUpdateExtension()
  const deleteMutation = useDeleteExtension()

  const upsertProvision = useUpsertProvision()
  const deleteProvision = useDeleteProvision()

  const extensions = (extData?.extensions || []) as ExtensionOverview[]

  const [editTarget, setEditTarget] = useState<Extension | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Extension | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [showSecretInModal, setShowSecretInModal] = useState(false)
  const [vmPasswordTouched, setVmPasswordTouched] = useState(false)
  const vmPasswordTouchedRef = useRef(false)

  const emptyForm = useCallback((): ExtForm => ({
    extensionId: '',
    name: '',
    outboundCid: '',
    secret: generateRandomSecret(),
    vmEnable: true,
    vmPassword: '',
    macAddress: '',
    lineKeys: DEFAULT_LINE_KEYS.map((k) => ({ ...k })),
  }), [])

  const [form, setForm] = useState<ExtForm>(emptyForm())
  const [isSaving, setIsSaving] = useState(false)

  const showModal = isCreating || editTarget !== null

  const resetVmPasswordTouched = useCallback(() => {
    vmPasswordTouchedRef.current = false
    setVmPasswordTouched(false)
  }, [])

  useEffect(() => {
    if (notification) {
      const t = setTimeout(() => setNotification(null), 5000)
      return () => clearTimeout(t)
    }
  }, [notification])

  // (removed) separate SSH status fetch

  const handleOpenCreate = useCallback(() => {
    setForm(emptyForm())
    resetVmPasswordTouched()
    setShowSecretInModal(false)
    setModalError(null)
    setIsCreating(true)
  }, [emptyForm, resetVmPasswordTouched])

  const handleOpenEdit = useCallback(async (ext: ExtensionOverview) => {
    const prov: any = (ext as any).provision || null
    resetVmPasswordTouched()
    setModalError(null)
    setForm({
      extensionId: ext.extensionId,
      name: ext.name || '',
      outboundCid: ext.outboundCid || '',
      secret: ext.extPassword || '',
      vmEnable: ext.vmEnabled !== false,
      vmPassword: ext.vmPassword || '',
      macAddress: prov ? formatMac(prov.macAddress) : '',
      lineKeys: Array.isArray(prov?.lineKeys) && prov.lineKeys.length
        ? DEFAULT_LINE_KEYS.map((d, i) => ({ ...d, ...(prov.lineKeys[i] || {}) }))
        : DEFAULT_LINE_KEYS.map((k) => ({ ...k })),
    })
    setShowSecretInModal(false)
    setEditTarget(ext)

    // Populate current voicemail PIN via SSH (GraphQL does not return it).
    if (ext.vmEnabled !== false) {
      try {
        const url = buildApiUrl(
          `/api/v1/integrations/freepbx/extensions/${ext.extensionId}/voicemail-pin`,
          selectedUserId
        )
        const { data } = await apiClient.get(url)
        const pinRaw = String(data?.data?.vmPassword || '')
        const pin = pinRaw.replace(/\D/g, '')
        if (pin && !vmPasswordTouchedRef.current) {
          setForm((p) => ({ ...p, vmPassword: pin }))
        }
      } catch {
        // Ignore; leave vmPassword as-is.
      }
    }
  }, [resetVmPasswordTouched, selectedUserId])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)

    if (!form.name.trim()) {
      setModalError('Display name is required.')
      return
    }

    const rawMac = form.macAddress.replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (rawMac && rawMac.length !== 12) {
      setModalError('MAC address must be exactly 12 hex characters or left blank.')
      return
    }

    setIsSaving(true)
    try {
      if (isCreating) {
        if (!form.extensionId.trim()) {
          setModalError('Extension number is required.')
          setIsSaving(false)
          return
        }
        if (!/^\d+$/.test(form.extensionId.trim())) {
          setModalError('Extension number must be numeric.')
          setIsSaving(false)
          return
        }

        await createMutation.mutateAsync({
          extensionId: form.extensionId.trim(),
          name: form.name.trim(),
          outboundCid: form.outboundCid.trim() || undefined,
          secret: form.secret || undefined,
          vmEnable: form.vmEnable,
          vmPassword: form.vmEnable ? form.vmPassword : undefined,
        })

        if (rawMac) {
          await upsertProvision.mutateAsync({
            extensionId: form.extensionId.trim(),
            macAddress: rawMac,
            lineKeys: form.lineKeys,
          })
        }

        setNotification({ type: 'success', message: `Extension ${form.extensionId} created successfully.` })
      } else if (editTarget) {
        const updateParams: any = { extensionId: editTarget.extensionId }
        if (form.name.trim() !== (editTarget.name || '')) updateParams.name = form.name.trim()
        if (form.outboundCid.trim() !== (editTarget.outboundCid || '')) updateParams.outboundCid = form.outboundCid.trim()
        if (form.secret && form.secret !== (editTarget.extPassword || '')) updateParams.secret = form.secret
        if (form.vmEnable !== (editTarget.vmEnabled !== false)) updateParams.vmEnable = form.vmEnable
        if (form.vmEnable && form.vmPassword) updateParams.vmPassword = form.vmPassword

        const hasExtChanges = Object.keys(updateParams).length > 1
        if (hasExtChanges) {
          await updateMutation.mutateAsync(updateParams)
        }

        const existingProv: any =
          extensions.find((e) => e.extensionId === editTarget.extensionId)?.provision || null
        if (rawMac) {
          await upsertProvision.mutateAsync({
            extensionId: editTarget.extensionId,
            macAddress: rawMac,
            lineKeys: form.lineKeys,
          })
        } else if (existingProv && !rawMac) {
          await deleteProvision.mutateAsync(editTarget.extensionId)
        }

        setNotification({ type: 'success', message: `Extension ${editTarget.extensionId} updated.` })
      }

      handleCloseModal()
    } catch (e: any) {
      const msg = apiErrorMessage(e, 'Failed to save extension.')
      setModalError(msg)
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, extensions, createMutation, updateMutation, upsertProvision, deleteProvision, handleCloseModal])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    const isOrphaned = (deleteTarget as ExtensionOverview).deletedFromPbx === true
    try {
      if (!isOrphaned) {
        await deleteMutation.mutateAsync(deleteTarget.extensionId)
      }
      const hasProv = Boolean(extensions.find((e) => e.extensionId === deleteTarget.extensionId)?.provision)
      if (hasProv || isOrphaned) {
        await deleteProvision.mutateAsync(deleteTarget.extensionId).catch(() => {})
      }
      if (isOrphaned) {
        queryClient.invalidateQueries({ queryKey: ['extensions-list'] })
      }
      setDeleteTarget(null)
      setNotification({
        type: 'success',
        message: isOrphaned
          ? `Provision record for extension ${deleteTarget.extensionId} removed.`
          : `Extension ${deleteTarget.extensionId} deleted.`,
      })
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to delete.'
      setNotification({ type: 'error', message: msg })
    }
  }, [deleteTarget, extensions, deleteMutation, deleteProvision, queryClient])

  const handleDownload = useCallback(async (extensionId: string) => {
    try {
      const url = buildApiUrl(`/api/v1/yealink/provisions/${extensionId}/download`, selectedUserId)
      const response = await apiClient.get(url, { responseType: 'blob' })
      const disposition = response.headers['content-disposition'] || ''
      const filenameMatch = disposition.match(/filename="?([^"]+)"?/)
      const filename = filenameMatch?.[1] || `${extensionId}.cfg`
      const blob = new Blob([response.data], { type: 'text/plain' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = filename
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e: any) {
      const msg = apiErrorMessage(e, 'Failed to download config.')
      setNotification({ type: 'error', message: msg })
    }
  }, [selectedUserId])

  // Client component: don't use next/navigation redirect() (can throw during hydration).
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isAllowed) {
      router.replace('/dashboard')
    }
  }, [status, isUserLoading, isAllowed, router])

  if (status === 'loading' || isUserLoading || status === 'unauthenticated' || !isAllowed) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  const errorMsg = listError ? apiErrorMessage(listError, 'Failed to load extensions.') : null

  return (
    <DashboardLayout>
      <div className="ext-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Extensions</h1>
            <p className="page-subtitle">
              {extData ? `${extData.totalCount} extension${extData.totalCount !== 1 ? 's' : ''}` : ''}
            </p>
          </div>
          <div className="header-actions">
            <button className="primary-btn" onClick={handleOpenCreate}>
              New
            </button>
          </div>
        </div>

        {notification && (
          <div className={`notification ${notification.type}`}>
            {notification.message}
          </div>
        )}

        {errorMsg && (
          <div className="notification error">
            {errorMsg}
          </div>
        )}

        {isLoading && !extData ? (
          <div className="loading-state">Loading extensions...</div>
        ) : extensions.length === 0 && !errorMsg ? (
          <div className="empty-state">
            <p>No extensions found.</p>
            <p className="empty-hint">Create your first extension or check your FreePBX SSH credentials in Integration settings.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ext-table">
              <thead>
                <tr>
                  <th>Extension</th>
                  <th>Display Name</th>
                  <th>Outbound CID</th>
                  <th>Model</th>
                  <th>MAC Address</th>
                  <th>IP</th>
                  <th>Last Provision</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center', width: 110 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {extensions.map((ext) => {
                  const isOrphaned = (ext as ExtensionOverview).deletedFromPbx === true
                  const prov = (ext as any).provision || null
                  const model = String(prov?.model || '').trim()
                  const ips = Array.isArray((ext as any).ips) ? (ext as any).ips : []
                  const ipText = formatIps(ips)
                  const lpText = formatProvision((ext as any).lastProvision)
                  const s = (ext as any).status === 'online' ? 'online' : 'offline'
                  return (
                    <tr key={ext.extensionId} className={isOrphaned ? 'orphaned-row' : ''}>
                      <td className="ext-number">{ext.extensionId}</td>
                      <td>
                        {isOrphaned
                          ? <span className="deleted-label">Deleted from PBX</span>
                          : (ext.name || '\u2014')}
                      </td>
                      <td>{isOrphaned ? '\u2014' : (ext.outboundCid || '\u2014')}</td>
                      <td>{model || '\u2014'}</td>
                      <td className="mac-cell">
                        {prov?.macAddress ? formatMac(prov.macAddress) : '\u2014'}
                      </td>
                      <td className="ip-cell" title={ips.join(', ')}>{isOrphaned ? '\u2014' : (ipText || '\u2014')}</td>
                      <td className="provision-cell" title={lpText}>{lpText || '\u2014'}</td>
                      <td className="status-cell">
                        {isOrphaned ? '\u2014' : (
                          <span className={`status-text ${s === 'online' ? 'online' : ''}`}>
                            {s === 'online' ? 'Online' : 'Offline'}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="actions-cell">
                          {!isOrphaned && prov ? (
                            <button
                              className="icon-action"
                              onClick={() => handleDownload(ext.extensionId)}
                              title="Download .cfg file"
                            >
                              <Download size={13} />
                            </button>
                          ) : (
                            <span className="icon-action-placeholder" />
                          )}
                          {!isOrphaned ? (
                            <button
                              className="icon-action"
                              onClick={() => handleOpenEdit(ext)}
                              title="Edit extension"
                            >
                              <PenSquare size={13} />
                            </button>
                          ) : (
                            <span className="icon-action-placeholder" />
                          )}
                          <button
                            className="icon-action delete"
                            onClick={() => setDeleteTarget(ext)}
                            disabled={deleteMutation.isPending}
                            title={isOrphaned ? 'Remove orphaned provision record' : 'Delete extension'}
                          >
                            <Trash size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Unified Create / Edit Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-title">
              {isCreating ? 'New Extension' : `Edit Extension ${editTarget?.extensionId}`}
            </h2>

            {modalError && (
              <div className="notification error" style={{ marginBottom: 12 }}>
                {modalError}
              </div>
            )}

            {/* Extension Fields */}
            {isCreating && (
              <div className="modal-field">
                <label>Extension Number *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="text-input"
                  placeholder="e.g. 200"
                  value={form.extensionId}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '')
                    setForm((p) => ({ ...p, extensionId: v }))
                  }}
                  autoFocus
                />
              </div>
            )}

            <div className="modal-field">
              <label>Display Name *</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. John Smith"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                autoFocus={!isCreating}
              />
            </div>

            <div className="modal-field">
              <label>Outbound CID</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. 2125551234"
                value={form.outboundCid}
                onChange={(e) => setForm((p) => ({ ...p, outboundCid: e.target.value }))}
              />
              <span className="field-hint">Overrides trunk caller ID for outbound calls</span>
            </div>

            <div className="modal-field">
              <label>Password</label>
              <div className="password-row">
                <div className="password-input-wrap">
                  <input
                    type={showSecretInModal ? 'text' : 'password'}
                    className="text-input password-input"
                    value={form.secret}
                    onChange={(e) => setForm((p) => ({ ...p, secret: e.target.value }))}
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    type="button"
                    className="eye-toggle"
                    onClick={() => setShowSecretInModal((p) => !p)}
                    title={showSecretInModal ? 'Hide password' : 'Show password'}
                  >
                    {showSecretInModal ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <button
                  type="button"
                  className="ghost-btn small"
                  onClick={() => setForm((p) => ({ ...p, secret: generateRandomSecret() }))}
                >
                  Generate
                </button>
              </div>
              <span className="field-hint">SIP registration password for the phone</span>
            </div>

            <div className="modal-field">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.vmEnable}
                  onChange={(e) => setForm((p) => ({ ...p, vmEnable: e.target.checked }))}
                />
                Enable Voicemail
              </label>
            </div>

            {form.vmEnable && (
              <div className="modal-field">
                <label>Voicemail Password</label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="text-input"
                  placeholder="Numeric PIN"
                  value={form.vmPassword}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '')
                    vmPasswordTouchedRef.current = true
                    if (!vmPasswordTouched) setVmPasswordTouched(true)
                    setForm((p) => ({ ...p, vmPassword: v }))
                  }}
                />
              </div>
            )}

            {/* Divider */}
            <div className="section-divider">
              <span>Phone Provisioning</span>
            </div>

            <div className="modal-field">
              <label>MAC Address</label>
              <input
                type="text"
                className="text-input mono-input"
                placeholder="AA:BB:CC:DD:EE:FF"
                value={form.macAddress}
                onChange={(e) => {
                  setForm((p) => ({ ...p, macAddress: autoFormatMac(e.target.value) }))
                }}
              />
              <span className="field-hint">Leave blank to skip provisioning. Enter the 12-character hex address from the phone label.</span>
            </div>

            {form.macAddress.replace(/[^0-9a-fA-F]/g, '').length > 0 && (
              <div className="modal-field">
                <label>Line Keys</label>
                <table className="linekey-table">
                  <thead>
                    <tr>
                      <th>Key</th>
                      <th>Type</th>
                      <th>Label</th>
                      <th>Value</th>
                      <th>Account</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.lineKeys.map((lk, idx) => {
                      const keyType = lk.type || 'disabled'
                      return (
                        <tr key={idx}>
                          <td className="linekey-name">{idx + 1}</td>
                          <td>
                            <select
                              className="linekey-select linekey-select-type"
                              value={keyType}
                              onChange={(e) => {
                                const val = e.target.value as 'line' | 'blf' | 'disabled'
                                setForm((p) => {
                                  const keys = [...p.lineKeys]
                                  if (val === 'line') keys[idx] = { type: 'line', account: lk.account || 1 }
                                  else if (val === 'blf') keys[idx] = { type: 'blf', label: '', value: '', account: lk.account || 1 }
                                  else keys[idx] = { type: 'disabled' }
                                  return { ...p, lineKeys: keys }
                                })
                              }}
                            >
                              <option value="disabled">Blank</option>
                              <option value="line">Line</option>
                              <option value="blf">BLF</option>
                            </select>
                          </td>
                          <td className="linekey-cell-label">
                            {keyType === 'blf' ? (
                              <input
                                className="linekey-input"
                                type="text"
                                placeholder="Label"
                                value={lk.label || ''}
                                onChange={(e) => setForm((p) => {
                                  const keys = [...p.lineKeys]
                                  keys[idx] = { ...keys[idx], label: e.target.value }
                                  return { ...p, lineKeys: keys }
                                })}
                              />
                            ) : keyType === 'line' ? (
                              <span className="linekey-static">
                                {[form.extensionId, form.name].filter(Boolean).join(' ')}
                              </span>
                            ) : (
                              <span className="linekey-placeholder" />
                            )}
                          </td>
                          <td className="linekey-cell-value">
                            {keyType === 'blf' ? (
                              <input
                                className="linekey-input"
                                type="text"
                                placeholder="Ext #"
                                value={lk.value || ''}
                                onChange={(e) => setForm((p) => {
                                  const keys = [...p.lineKeys]
                                  keys[idx] = { ...keys[idx], value: e.target.value }
                                  return { ...p, lineKeys: keys }
                                })}
                              />
                            ) : (
                              <span className="linekey-placeholder" />
                            )}
                          </td>
                          <td className="linekey-cell-account">
                            {keyType !== 'disabled' ? (
                              <select
                                className="linekey-select linekey-select-account"
                                value={lk.account || 1}
                                onChange={(e) => setForm((p) => {
                                  const keys = [...p.lineKeys]
                                  keys[idx] = { ...keys[idx], account: Number(e.target.value) }
                                  return { ...p, lineKeys: keys }
                                })}
                              >
                                <option value={1}>1</option>
                                <option value={2}>2</option>
                                <option value={3}>3</option>
                                <option value={4}>4</option>
                              </select>
                            ) : (
                              <span className="linekey-placeholder" />
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <span className="field-hint">Disabled keys will be explicitly cleared on the phone.</span>
              </div>
            )}

            <div className="modal-actions">
              <button className="ghost-btn" onClick={handleCloseModal}>
                Cancel
              </button>
              <button
                className="primary-btn"
                onClick={handleSave}
                disabled={isSaving}
              >
                {isSaving ? 'Saving...' : (isCreating ? 'Create Extension' : 'Save Changes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (() => {
        const isOrphanedDel = (deleteTarget as ExtensionOverview).deletedFromPbx === true
        return (
          <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
            <div className="modal modal-small" onClick={(e) => e.stopPropagation()}>
              <h2 className="modal-title">
                {isOrphanedDel ? 'Remove Provision Record' : 'Delete Extension'}
              </h2>
              <p className="modal-body">
                {isOrphanedDel
                  ? <>Remove the orphaned provision record for extension <strong>{deleteTarget.extensionId}</strong>? The extension no longer exists on FreePBX.</>
                  : <>Are you sure you want to delete extension <strong>{deleteTarget.extensionId}</strong>
                    {deleteTarget.name ? ` (${deleteTarget.name})` : ''}? This cannot be undone.</>}
              </p>
              <div className="modal-actions">
                <button className="ghost-btn" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </button>
                <button
                  className="delete-btn-confirm"
                  onClick={handleDelete}
                  disabled={deleteMutation.isPending}
                >
                  {deleteMutation.isPending ? 'Removing...' : isOrphanedDel ? 'Remove' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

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
          border-radius: 6px;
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
        .ghost-btn.small {
          padding: 6px 12px;
          font-size: 12px;
        }
        .primary-btn {
          padding: 8px 18px;
          background: var(--app-accent);
          color: #fff;
          border: none;
          border-radius: 6px;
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
        .notification {
          padding: 10px 16px;
          border-radius: 6px;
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
          border-radius: 6px;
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
        .ext-number {
          font-weight: 600;
          font-variant-numeric: tabular-nums;
        }
        .password-row {
          display: flex;
          gap: 8px;
        }
        .password-input-wrap {
          flex: 1;
          position: relative;
        }
        .password-input {
          padding-right: 36px !important;
        }
        .eye-toggle {
          position: absolute;
          right: 8px;
          top: 50%;
          transform: translateY(-50%);
          background: none;
          border: none;
          cursor: pointer;
          padding: 4px;
          color: #787774;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 4px;
        }
        .eye-toggle:hover {
          color: #37352f;
          background: #f0f0ee;
        }
        .mac-cell {
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
          font-size: 12px;
          white-space: nowrap;
        }
        .ip-cell {
          font-size: 12px;
          white-space: nowrap;
        }
        .provision-cell {
          font-size: 12px;
          white-space: nowrap;
        }
        .orphaned-row {
          background: #fafaf9;
        }
        .orphaned-row td {
          color: #a5a5a0;
        }
        .orphaned-row .ext-number {
          color: #a5a5a0;
        }
        .deleted-label {
          color: #c0362c;
          font-size: 12px;
          font-style: italic;
        }
        .status-cell {
          white-space: nowrap;
        }
        .status-text {
          font-size: 13px;
          color: inherit;
        }
        .status-text.online {
          color: var(--app-accent);
          font-weight: 600;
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
          border-radius: 6px;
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
        .icon-action.delete:hover:not(:disabled) {
          background: #fce8e6;
          color: #c0362c;
        }
        .icon-action:disabled {
          opacity: 0.35;
          cursor: not-allowed;
        }
        .icon-action-placeholder {
          display: inline-block;
          width: 28px;
          height: 28px;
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
        .modal-field {
          margin-bottom: 16px;
        }
        .modal-field label {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .text-input {
          width: 100%;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          padding: 9px 12px;
          background: #fff;
          font-size: 13px;
          color: #37352f;
          box-sizing: border-box;
          font-family: inherit;
        }
        .text-input:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }
        .mono-input {
          font-family: 'SF Mono', 'Menlo', 'Monaco', monospace;
        }
        .field-hint {
          display: block;
          font-size: 11px;
          color: #a5a5a0;
          margin-top: 4px;
        }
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
        .linekey-table {
          width: 100%;
          table-layout: fixed;
          border-collapse: collapse;
          font-size: 13px;
        }
        .linekey-table th:nth-child(1) { width: 8%; }
        .linekey-table th:nth-child(2) { width: 18%; }
        .linekey-table th:nth-child(3) { width: 30%; }
        .linekey-table th:nth-child(4) { width: 30%; }
        .linekey-table th:nth-child(5) { width: 14%; }
        .linekey-table th {
          text-align: left;
          font-size: 11px;
          font-weight: 600;
          color: #787774;
          text-transform: uppercase;
          letter-spacing: 0.3px;
          padding: 6px 6px 6px 0;
          border-bottom: 1px solid #e9e9e7;
        }
        .linekey-table td {
          padding: 6px 6px 6px 0;
          vertical-align: middle;
          border-bottom: 1px solid #f0f0ee;
        }
        .linekey-placeholder {
          display: inline-block;
          min-height: 18px;
          width: 100%;
          color: #c4c4bf;
          font-size: 13px;
        }
        .linekey-table tr:last-child td {
          border-bottom: none;
        }
        .linekey-table th:first-child { text-align: center; }
        .linekey-table td:nth-child(2),
        .linekey-table th:nth-child(2) {
          padding-left: 10px;
        }
        .linekey-name {
          font-weight: 500;
          color: #37352f;
          white-space: nowrap;
          text-align: center;
        }
        .linekey-select {
          width: 100%;
          padding: 4px 6px;
          border: 1px solid #e0e0de;
          border-radius: 4px;
          font-size: 13px;
          font-family: inherit;
          background: #fff;
          color: #37352f;
        }
        .linekey-select-account {
          width: 46px;
          padding-right: 0;
        }
        .linekey-cell-account {
          white-space: nowrap;
        }
        .linekey-select:focus {
          outline: none;
          border-color: var(--app-accent, #7c5cfc);
        }
        .linekey-input {
          width: 100%;
          padding: 4px 6px;
          border: 1px solid #e0e0de;
          border-radius: 4px;
          font-size: 13px;
          font-family: inherit;
          color: #37352f;
          box-sizing: border-box;
        }
        .linekey-input:focus {
          outline: none;
          border-color: var(--app-accent, #7c5cfc);
        }
        .linekey-static {
          color: #787774;
          font-size: 13px;
        }
        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 24px;
        }
        .delete-btn-confirm {
          padding: 8px 18px;
          background: #c0362c;
          color: #fff;
          border: none;
          border-radius: 6px;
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
