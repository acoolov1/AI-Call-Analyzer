'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { SquarePen, Trash } from 'lucide-react'
import {
  RING_GROUP_RING_TIME,
  RING_GROUP_STRATEGIES,
  RING_GROUP_STRATEGY_LABELS,
  isExtensionDestination,
  type RingGroup,
  type RingGroupInput,
  type RingGroupStrategy,
} from '@wisecall/types'
import { useUser } from '@/hooks/use-user'
import { useTenantAccountId } from '@/contexts/TenantScopeContext'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useAdminSites } from '@/hooks/use-admin-sites'
import { useAsteriskExtensions } from '@/hooks/use-asterisk-extensions'
import { useRingGroups, useCreateRingGroup, useUpdateRingGroup, useDeleteRingGroup } from '@/hooks/use-ring-groups'
import { extensionLabel, sortByExtension } from '@/lib/extensions'
import { destinationLabel, ringGroupLabel } from '@/lib/destinations'
import { apiErrorMessage } from '@/lib/api-errors'
import Page from '@/components/ui/Page'
import Button from '@/components/ui/Button'
import IconButton from '@/components/ui/IconButton'
import Notice, { useNotice } from '@/components/ui/Notice'
import DataTable, { type DataColumn } from '@/components/ui/DataTable'
import EmptyState from '@/components/ui/EmptyState'
import Modal from '@/components/ui/Modal'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import FormField from '@/components/ui/FormField'
import Toggle from '@/components/ui/Toggle'
import SiteOptions from '@/components/ui/SiteOptions'
import DestinationPicker, { type Destination } from '@/components/pbx/DestinationPicker'
import RingGroupMembers from '@/components/pbx/RingGroupMembers'

interface RingGroupForm {
  number: string
  name: string
  siteId: string
  strategy: RingGroupStrategy
  ringTime: string
  cidPrefix: string
  skipBusy: boolean
  memberIds: string[]
  /** Where unanswered calls go; the target is an extension or ring group id. */
  noAnswer: Destination
}

const emptyForm: RingGroupForm = {
  number: '',
  name: '',
  siteId: '',
  strategy: 'ring_all',
  ringTime: String(RING_GROUP_RING_TIME.default),
  cidPrefix: '',
  skipBusy: false,
  memberIds: [],
  noAnswer: { destType: 'hangup', target: '' },
}

const STRATEGY_HINTS: Record<RingGroupStrategy, string> = {
  ring_all: 'Every member rings at once; the first to answer gets the call.',
  hunt: 'Members ring one at a time, in the order below, each for the ring time.',
}

export default function RingGroupsView() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const tenantAccountId = useTenantAccountId()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const isAllowed = isSuperAdmin(currentUser) || hasPermission(myPermissions, 'ring_groups.view')
  const canEdit = hasPermission(myPermissions, 'ring_groups.edit')
  const canDelete = hasPermission(myPermissions, 'ring_groups.delete')
  const effectiveAccountId = tenantAccountId || currentUser?.accountId || null

  const { data: groupData, isLoading, error: listError } = useRingGroups({ enabled: isAllowed })
  const { data: extData } = useAsteriskExtensions({ enabled: isAllowed })
  const { data: sites = [] } = useAdminSites(effectiveAccountId, { enabled: !!effectiveAccountId && isAllowed })
  const createMutation = useCreateRingGroup()
  const updateMutation = useUpdateRingGroup()
  const deleteMutation = useDeleteRingGroup()

  const groups = useMemo(
    () => [...(groupData?.ringGroups || [])].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
    [groupData]
  )
  // Fax extensions can't take voice calls, so they never join or catch a group's calls.
  const voiceExtensions = useMemo(
    () => sortByExtension((extData?.extensions || []).filter((ext) => ext.type !== 'fax')),
    [extData]
  )
  const extensionById = useMemo(() => new Map(voiceExtensions.map((ext) => [ext.id, ext])), [voiceExtensions])
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const siteName = useCallback((id: string | null) => sites.find((s) => s.id === id)?.name || null, [sites])

  const [notice, setNotice] = useNotice()
  const [isCreating, setIsCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<RingGroup | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RingGroup | null>(null)
  const [form, setForm] = useState<RingGroupForm>(emptyForm)
  const [modalError, setModalError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  useEffect(() => {
    if (status === 'authenticated' && !isUserLoading && !isPermsLoading && !isAllowed) router.replace('/console/accounts')
  }, [status, isUserLoading, isPermsLoading, isAllowed, router])

  const handleOpenCreate = useCallback(() => {
    setForm(emptyForm)
    setModalError(null)
    setIsCreating(true)
  }, [])

  const handleOpenEdit = useCallback((group: RingGroup) => {
    setForm({
      number: group.number,
      name: group.name,
      siteId: group.siteId || '',
      strategy: group.strategy,
      ringTime: String(group.ringTime),
      cidPrefix: group.cidPrefix,
      skipBusy: group.skipBusy,
      memberIds: group.memberIds,
      noAnswer: { destType: group.noAnswerDestType, target: group.noAnswerExtensionId || group.noAnswerRingGroupId || '' },
    })
    setModalError(null)
    setEditTarget(group)
  }, [])

  const handleCloseModal = useCallback(() => {
    setIsCreating(false)
    setEditTarget(null)
  }, [])

  const handleSave = useCallback(async () => {
    setModalError(null)
    if (isCreating && !/^\d+$/.test(form.number.trim())) {
      setModalError('The ring group number must be digits only.')
      return
    }
    if (!form.name.trim()) {
      setModalError('Name is required.')
      return
    }
    const { destType, target } = form.noAnswer
    if (!destType || (destType !== 'hangup' && !target)) {
      setModalError('Choose where unanswered calls go.')
      return
    }

    setIsSaving(true)
    try {
      const params: RingGroupInput = {
        ...(isCreating ? { number: form.number.trim() } : {}),
        name: form.name.trim(),
        siteId: form.siteId || null,
        strategy: form.strategy,
        ringTime: Number(form.ringTime),
        cidPrefix: form.cidPrefix.trim(),
        skipBusy: form.skipBusy,
        memberIds: form.memberIds,
        noAnswerDestType: destType,
        noAnswerExtensionId: isExtensionDestination(destType) ? target : null,
        noAnswerRingGroupId: destType === 'ring_group' ? target : null,
      }
      const res = editTarget
        ? await updateMutation.mutateAsync({ id: editTarget.id, params })
        : await createMutation.mutateAsync(params)
      setNotice({
        type: res.warning ? 'info' : 'success',
        message: res.warning || `Ring group ${ringGroupLabel(res.data)} ${editTarget ? 'updated' : 'created'}.`,
      })
      handleCloseModal()
    } catch (e) {
      setModalError(apiErrorMessage(e, 'Failed to save ring group.'))
    } finally {
      setIsSaving(false)
    }
  }, [form, isCreating, editTarget, createMutation, updateMutation, handleCloseModal, setNotice])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      const res = await deleteMutation.mutateAsync(deleteTarget.id)
      setNotice({ type: res.warning ? 'info' : 'success', message: res.warning || `Ring group ${ringGroupLabel(deleteTarget)} deleted.` })
    } catch (e) {
      setNotice({ type: 'error', message: apiErrorMessage(e, 'Failed to delete ring group.') })
    } finally {
      setDeleteTarget(null)
    }
  }, [deleteTarget, deleteMutation, setNotice])

  if (status === 'loading' || isUserLoading || isPermsLoading || status === 'unauthenticated' || !isAllowed) {
    return <div />
  }

  const memberNames = (group: RingGroup) =>
    group.memberIds.flatMap((id) => extensionById.get(id) || []).map((ext) => extensionLabel(ext)).join(', ')
  const unansweredLabel = (group: RingGroup) => {
    const ext = group.noAnswerExtensionId ? extensionById.get(group.noAnswerExtensionId) : null
    const target = group.noAnswerRingGroupId ? groupById.get(group.noAnswerRingGroupId) : null
    return destinationLabel(group.noAnswerDestType, ext ? extensionLabel(ext) : target ? ringGroupLabel(target) : '')
  }

  const columns: DataColumn<RingGroup>[] = [
    { header: 'Number', kind: 'primary', cell: (g) => g.number },
    { header: 'Name', kind: 'text', cell: (g) => g.name, title: (g) => g.name },
    { header: 'Strategy', kind: 'text', cell: (g) => RING_GROUP_STRATEGY_LABELS[g.strategy] },
    { header: 'Members', kind: 'text', cell: (g) => memberNames(g) || '\u2014', title: memberNames },
    { header: 'Site', kind: 'text', cell: (g) => siteName(g.siteId) || '\u2014' },
    { header: 'Unanswered Calls', kind: 'text', cell: unansweredLabel, title: unansweredLabel },
    {
      header: 'Actions',
      kind: 'actions',
      cell: (g) => (
        <>
          {canEdit && (
            <IconButton title="Edit ring group" onClick={() => handleOpenEdit(g)}>
              <SquarePen size={13} />
            </IconButton>
          )}
          {canDelete && (
            <IconButton title="Delete ring group" danger onClick={() => setDeleteTarget(g)} disabled={deleteMutation.isPending}>
              <Trash size={13} />
            </IconButton>
          )}
        </>
      ),
    },
  ]

  return (
    <Page
      title="Ring Groups"
      subtitle={groupData ? `${groups.length} ring group${groups.length !== 1 ? 's' : ''}` : null}
      actions={canEdit && <Button onClick={handleOpenCreate}>New</Button>}
    >
      {notice && <Notice type={notice.type}>{notice.message}</Notice>}
      {listError && <Notice type="error">{apiErrorMessage(listError, 'Failed to load ring groups.')}</Notice>}

      <DataTable
        columns={columns}
        rows={groups}
        rowKey={(g) => g.id}
        isLoading={isLoading && !groupData}
        loadingText="Loading ring groups..."
        empty={
          !listError && (
            <EmptyState
              title="No ring groups yet."
              hint="A ring group is a number that rings several extensions, like Sales or Support. Point a number at it to take outside calls."
            />
          )
        }
      />

      {(isCreating || editTarget) && (
        <Modal
          title={editTarget ? `Edit Ring Group ${ringGroupLabel(editTarget)}` : 'New Ring Group'}
          onClose={handleCloseModal}
          error={modalError}
          actions={
            <>
              <Button variant="ghost" onClick={handleCloseModal}>Cancel</Button>
              {canEdit && <Button onClick={handleSave} disabled={isSaving}>{isSaving ? 'Saving...' : 'Save'}</Button>}
            </>
          }
        >
          <FormField
            label="Number *"
            hint={editTarget ? 'A ring group keeps its number.' : 'Extensions dial this number to reach the group. Digits only, not used by an extension.'}
          >
            <input
              type="text"
              inputMode="numeric"
              className="text-input"
              placeholder="e.g. 600"
              value={form.number}
              onChange={(e) => setForm((prev) => ({ ...prev, number: e.target.value }))}
              disabled={!!editTarget}
              autoFocus={!editTarget}
            />
          </FormField>

          <FormField label="Name *">
            <input
              type="text"
              className="text-input"
              placeholder="e.g. Sales"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              autoFocus={!!editTarget}
            />
          </FormField>

          <FormField label="Site" hint="Optional. Lets you add the site's extensions below in one click.">
            <select
              className="text-input"
              value={form.siteId}
              onChange={(e) => setForm((prev) => ({ ...prev, siteId: e.target.value }))}
            >
              <SiteOptions sites={sites} noneLabel="No site" />
            </select>
          </FormField>

          <FormField label="Members" group hint={form.strategy === 'hunt' ? 'Hunt rings members in this order.' : undefined}>
            <RingGroupMembers
              memberIds={form.memberIds}
              onChange={(memberIds) => setForm((prev) => ({ ...prev, memberIds }))}
              extensions={voiceExtensions}
              siteId={form.siteId}
              siteName={siteName(form.siteId)}
            />
          </FormField>

          <FormField label="Ring Strategy" hint={STRATEGY_HINTS[form.strategy]}>
            <select
              className="text-input"
              value={form.strategy}
              onChange={(e) => setForm((prev) => ({ ...prev, strategy: e.target.value as RingGroupStrategy }))}
            >
              {RING_GROUP_STRATEGIES.map((strategy) => (
                <option key={strategy} value={strategy}>{RING_GROUP_STRATEGY_LABELS[strategy]}</option>
              ))}
            </select>
          </FormField>

          <FormField
            label="Ring Time (seconds)"
            hint={`How long phones ring${form.strategy === 'hunt' ? ' (each member)' : ''} before the call moves on. ${RING_GROUP_RING_TIME.min} to ${RING_GROUP_RING_TIME.max}.`}
          >
            <input
              type="number"
              className="text-input"
              min={RING_GROUP_RING_TIME.min}
              max={RING_GROUP_RING_TIME.max}
              value={form.ringTime}
              onChange={(e) => setForm((prev) => ({ ...prev, ringTime: e.target.value }))}
            />
          </FormField>

          <FormField label="Caller ID Prefix" hint="Shown before the caller's name so members know which group is ringing, e.g. “Sales”.">
            <input
              type="text"
              className="text-input"
              maxLength={20}
              placeholder="e.g. Sales"
              value={form.cidPrefix}
              onChange={(e) => setForm((prev) => ({ ...prev, cidPrefix: e.target.value }))}
            />
          </FormField>

          <FormField label="Busy Phones" group hint="Don't ring members who are already on a call.">
            <Toggle
              checked={form.skipBusy}
              onChange={(skipBusy) => setForm((prev) => ({ ...prev, skipBusy }))}
              label="Skip busy members"
            />
          </FormField>

          <DestinationPicker
            label="Unanswered Calls Go To"
            value={form.noAnswer}
            onChange={(noAnswer) => setForm((prev) => ({ ...prev, noAnswer }))}
            extensions={voiceExtensions.map((ext) => ({ value: ext.id, label: extensionLabel(ext), hasMailbox: ext.voicemailEnabled }))}
            ringGroups={groups.filter((g) => g.id !== editTarget?.id).map((g) => ({ value: g.id, label: ringGroupLabel(g) }))}
          />
        </Modal>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete Ring Group"
          pending={deleteMutation.isPending}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        >
          Are you sure you want to delete ring group <strong>{ringGroupLabel(deleteTarget)}</strong>? Extensions will no
          longer be able to dial {deleteTarget.number}.
        </ConfirmDialog>
      )}
    </Page>
  )
}
