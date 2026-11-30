'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { redirect } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import DashboardLayout from '@/components/DashboardLayout'
import apiClient from '@/lib/api-client'
import {
  useCdrStatus,
  useCdrSync,
  useSshStatus,
  usePbxTimezone,
  useCdrTimezone,
  useSetPbxTimezone,
  useSetupGraphql,
  useSetupMysqlCdr,
  useListGraphqlApps,
  useListMysqlUsers,
  useDeleteGraphqlApp,
  useConnectGraphqlApp,
  useDeleteMysqlUser,
  useConnectMysqlUser,
  useListCertificates,
  useListPbxPorts,
  useGenerateCertificate,
  useDeleteCertificate,
  useSetDefaultCertificate,
  useRunRetentionNow,
} from '@/hooks/use-interactions'
import type { FreePbxSettings } from '@/types/interaction'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { buildApiUrl } from '@/lib/api-helpers'
import { useUser } from '@/hooks/use-user'
import { useAccountSettings, useSaveAccountSettings } from '@/hooks/use-account-settings'
import { isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { Link2, PenSquare, Trash, Eye, EyeOff, CheckSquare2, Square, Star } from 'lucide-react'

const DEFAULT_GQL_SCOPES = 'gql rest'
const SSH_MYSQL_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost'])

const defaultSettings: FreePbxSettings = {
  enabled: false,
  calls_sync_enabled: false,
  call_history_include_inbound: true,
  call_history_include_outbound: false,
  call_history_include_internal: false,
  mysql_host: '',
  mysql_port: 3306,
  mysql_username: '',
  mysql_database: 'asteriskcdrdb',
  hasMysqlPassword: false,
  ssh_host: '',
  ssh_port: 22,
  ssh_username: '',
  ssh_base_path: '/var/spool/asterisk/monitor',
  hasSshPassword: false,
  hasSshPrivateKey: false,
  retention_enabled: false,
  retention_days: 30,
  retention_run_time: '02:00',
}

export default function FreePbxSettingsPage() {
  const { data: session, status } = useSession()
  const { selectedUserId, selectedAccountId } = useAdminUser()
  const { data: currentUser, isLoading: isCurrentUserLoading } = useUser()
  const { data: myPermissions, isLoading: isPermsLoading } = useMyPermissions({ enabled: !!currentUser })
  const canEdit = hasPermission(myPermissions, 'freepbx_integration.edit')
  const queryClient = useQueryClient()
  const effectiveAccountId = selectedAccountId || currentUser?.accountId || null
  const { data: accountSettings, isLoading: isLoadingAccountSettings, error: accountSettingsError } = useAccountSettings(effectiveAccountId)
  const saveAccountSettingsMutation = useSaveAccountSettings(effectiveAccountId)
  const adminScope = { userId: selectedUserId, accountId: selectedAccountId }

  const { data: cdrStatusData, isLoading: isCdrStatusLoading } = useCdrStatus(adminScope)
  const syncMutation = useCdrSync(adminScope)
  const setupGraphqlMutation = useSetupGraphql()
  const setupMysqlCdrMutation = useSetupMysqlCdr()
  const deleteGraphqlAppMutation = useDeleteGraphqlApp()
  const connectGraphqlAppMutation = useConnectGraphqlApp()
  const deleteMysqlUserMutation = useDeleteMysqlUser()
  const connectMysqlUserMutation = useConnectMysqlUser()
  const generateCertMutation = useGenerateCertificate()
  const deleteCertMutation = useDeleteCertificate()
  const setDefaultCertMutation = useSetDefaultCertificate()
  const runRetentionNowMutation = useRunRetentionNow(adminScope)

  const [form, setForm] = useState({
    ...defaultSettings,
    mysql_password: '',
    mysqlPasswordChanged: false,
    ssh_password: '',
    sshPasswordChanged: false,
    ssh_private_key: '',
    sshPrivateKeyChanged: false,
    ssh_passphrase: '',
    sshPassphraseChanged: false,
    graphql_client_id: '',
    graphql_client_secret: '',
    graphqlClientSecretChanged: false,
    hasGraphqlClientSecret: false,
    graphql_tls: false,
    graphql_host: '',
    graphql_port: '',
  })
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<string>('')
  const [messageType, setMessageType] = useState<'success' | 'error' | 'info'>('info')
  const [recordingsStats, setRecordingsStats] = useState<null | { basePath: string; fileCount: number; sizeMB: number; firstDay?: string | null; lastDay?: string | null }>(null)
  const [isLoadingRecordingsStats, setIsLoadingRecordingsStats] = useState(false)
  const [recordingsStatsError, setRecordingsStatsError] = useState<string>('')

  const [showMysqlPassword, setShowMysqlPassword] = useState(false)
  const [isLoadingMysqlPassword, setIsLoadingMysqlPassword] = useState(false)
  const [mysqlPasswordRevealError, setMysqlPasswordRevealError] = useState<string>('')

  const [setupGraphqlMsg, setSetupGraphqlMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [setupMysqlMsg, setSetupMysqlMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [showSshEdit, setShowSshEdit] = useState(false)
  const [sshEditShowPassword, setSshEditShowPassword] = useState(false)
  const [sshEditShowKey, setSshEditShowKey] = useState(false)
  const [showSshDeleteConfirm, setShowSshDeleteConfirm] = useState(false)
  const [showNewMysqlForm, setShowNewMysqlForm] = useState(false)
  const [newMysqlUsername, setNewMysqlUsername] = useState('wisecall')
  const [newMysqlDatabase, setNewMysqlDatabase] = useState('asteriskcdrdb')
  const [deleteMysqlConfirm, setDeleteMysqlConfirm] = useState<{ user: string; host: string } | null>(null)
  const [editMysqlUser, setEditMysqlUser] = useState<{ user: string; host: string; port: string; database: string; password: string } | null>(null)
  const [editMysqlShowPassword, setEditMysqlShowPassword] = useState(false)
  const [showNewAppForm, setShowNewAppForm] = useState(false)
  const [newAppName, setNewAppName] = useState('wisecall')
  const [newAppScopes, setNewAppScopes] = useState(DEFAULT_GQL_SCOPES)
  const [newAppTls, setNewAppTls] = useState(true)
  const [newAppPort, setNewAppPort] = useState('')
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
  const [editApp, setEditApp] = useState<{ client_id: string; name: string; host: string; port: string; tls: boolean; secret: string } | null>(null)
  const [editShowSecret, setEditShowSecret] = useState(false)
  const [retentionSaving, setRetentionSaving] = useState(false)
  const [retentionMsg, setRetentionMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const sshFormSnapshot = useRef<typeof form | null>(null)

  const [showNewCertForm, setShowNewCertForm] = useState(false)
  const [newCertName, setNewCertName] = useState('')
  const [deleteCertConfirm, setDeleteCertConfirm] = useState<{ cid: string; basename: string } | null>(null)
  const [setDefaultConfirm, setSetDefaultConfirm] = useState<{ cid: string; basename: string } | null>(null)
  const [showTzChange, setShowTzChange] = useState(false)
  const [selectedTz, setSelectedTz] = useState('')

  const hasSshCreds = Boolean(form.ssh_host) && Boolean(form.ssh_username) && (Boolean(form.hasSshPassword) || Boolean(form.hasSshPrivateKey))
  const gqlAppsQuery = useListGraphqlApps(hasSshCreds, adminScope)
  const mysqlUsersQuery = useListMysqlUsers(hasSshCreds, adminScope)
  const certsQuery = useListCertificates(hasSshCreds, adminScope)
  const pbxPortsQuery = useListPbxPorts(hasSshCreds, adminScope)
  const sshStatusQuery = useSshStatus(hasSshCreds, adminScope)
  const pbxTzQuery = usePbxTimezone(hasSshCreds, adminScope)
  const cdrTzQuery = useCdrTimezone(hasSshCreds, adminScope)
  const setPbxTzMutation = useSetPbxTimezone()

  useEffect(() => {
    if (accountSettings?.freepbxSettings) {
      setShowMysqlPassword(false)
      setIsLoadingMysqlPassword(false)
      setMysqlPasswordRevealError('')
      setForm({
        enabled: accountSettings.freepbxSettings.enabled ?? false,
        calls_sync_enabled: accountSettings.freepbxSettings.calls_sync_enabled ?? false,
        call_history_include_inbound: accountSettings.freepbxSettings.call_history_include_inbound !== false,
        call_history_include_outbound: accountSettings.freepbxSettings.call_history_include_outbound !== false,
        call_history_include_internal: accountSettings.freepbxSettings.call_history_include_internal !== false,
        mysql_host: accountSettings.freepbxSettings.mysql_host || '',
        mysql_port: accountSettings.freepbxSettings.mysql_port || 3306,
        mysql_username: accountSettings.freepbxSettings.mysql_username || '',
        mysql_database: accountSettings.freepbxSettings.mysql_database || 'asteriskcdrdb',
        hasMysqlPassword: accountSettings.freepbxSettings.hasMysqlPassword ?? false,
        ssh_host: accountSettings.freepbxSettings.ssh_host || '',
        ssh_port: accountSettings.freepbxSettings.ssh_port || 22,
        ssh_username: accountSettings.freepbxSettings.ssh_username || '',
        ssh_base_path: accountSettings.freepbxSettings.ssh_base_path || '/var/spool/asterisk/monitor',
        hasSshPassword: accountSettings.freepbxSettings.hasSshPassword ?? false,
        hasSshPrivateKey: accountSettings.freepbxSettings.hasSshPrivateKey ?? false,
        retention_enabled: accountSettings.freepbxSettings.retention_enabled ?? false,
        retention_days: accountSettings.freepbxSettings.retention_days ?? 30,
        retention_run_time: accountSettings.freepbxSettings.retention_run_time || '02:00',
        mysql_password: '',
        mysqlPasswordChanged: false,
        ssh_password: '',
        sshPasswordChanged: false,
        ssh_private_key: '',
        sshPrivateKeyChanged: false,
        ssh_passphrase: '',
        sshPassphraseChanged: false,
        graphql_client_id: accountSettings.freepbxSettings.graphql_client_id || '',
        graphql_client_secret: '',
        graphqlClientSecretChanged: false,
        hasGraphqlClientSecret: accountSettings.freepbxSettings.hasGraphqlClientSecret ?? false,
        graphql_tls: accountSettings.freepbxSettings.graphql_tls ?? false,
        graphql_host: accountSettings.freepbxSettings.graphql_host || '',
        graphql_port: accountSettings.freepbxSettings.graphql_port || '',
      })
    }
  }, [accountSettings?.freepbxSettings])

  const parseYmd = (ymd: string | null | undefined) => {
    const s = String(ymd || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
    const [yyyy, mm, dd] = s.split('-')
    const y = Number.parseInt(yyyy, 10)
    const m = Number.parseInt(mm, 10)
    const d = Number.parseInt(dd, 10)
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null
    if (m < 1 || m > 12) return null
    if (d < 1 || d > 31) return null
    return { y, m, d, yyyy, mm, dd }
  }

  const formatDayDisplay = (ymd: string | null | undefined) => {
    const parsed = parseYmd(ymd)
    if (!parsed) return null
    return `${parsed.mm}/${parsed.dd}/${parsed.yyyy.slice(2)}`
  }

  const computeInclusiveDays = (firstYmd: string | null | undefined, lastYmd: string | null | undefined) => {
    const a = parseYmd(firstYmd)
    const b = parseYmd(lastYmd)
    if (!a || !b) return null
    const startUtc = Date.UTC(a.y, a.m - 1, a.d)
    const endUtc = Date.UTC(b.y, b.m - 1, b.d)
    if (!Number.isFinite(startUtc) || !Number.isFinite(endUtc) || endUtc < startUtc) return null
    return Math.floor((endUtc - startUtc) / (24 * 60 * 60 * 1000)) + 1
  }

  const formatUtcIsoInTz = (isoUtc: string | null | undefined) => {
    const s = String(isoUtc || '').trim()
    if (!s) return null
    const dt = new Date(s)
    if (Number.isNaN(dt.getTime())) return null
    const tz = String((currentUser as any)?.timezone || 'UTC')
    const makeFormatter = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: '2-digit',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
    const formatWith = (timeZone: string) => {
      const parts = makeFormatter(timeZone).formatToParts(dt)
      const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
      const mm = get('month')
      const dd = get('day')
      const yy = get('year')
      const hh = get('hour')
      const min = get('minute')
      const ap = get('dayPeriod')
      if (!mm || !dd || !yy || !hh || !min || !ap) return null
      return `${mm}/${dd}/${yy} ${hh}:${min} ${ap}`
    }
    try {
      return formatWith(tz) || formatWith('UTC')
    } catch {
      return formatWith('UTC')
    }
  }

  const handleToggleShowMysqlPassword = async () => {
    setMysqlPasswordRevealError('')
    if (showMysqlPassword) { setShowMysqlPassword(false); return }
    if (form.mysql_password) { setShowMysqlPassword(true); return }
    if (!form.hasMysqlPassword) { setShowMysqlPassword(true); return }
    setIsLoadingMysqlPassword(true)
    try {
      const url = buildApiUrl('/api/v1/user/freepbx/mysql-password', { userId: selectedUserId, accountId: selectedAccountId })
      const { data } = await apiClient.get(url)
      const password = data?.data?.mysql_password
      setForm((prev) => ({ ...prev, mysql_password: typeof password === 'string' ? password : '' }))
      setShowMysqlPassword(true)
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Failed to reveal saved password'
      setMysqlPasswordRevealError(String(msg))
      setShowMysqlPassword(false)
    } finally {
      setIsLoadingMysqlPassword(false)
    }
  }

  useEffect(() => {
    const sshCfg = accountSettings?.freepbxSettings
    const hasCreds =
      Boolean(sshCfg?.ssh_host) &&
      Boolean(sshCfg?.ssh_username) &&
      (Boolean(sshCfg?.hasSshPassword) || Boolean(sshCfg?.hasSshPrivateKey))
    if (!hasCreds) {
      setRecordingsStats(null)
      setRecordingsStatsError('')
      setIsLoadingRecordingsStats(false)
      return
    }
    let cancelled = false
    async function load() {
      setIsLoadingRecordingsStats(true)
      setRecordingsStatsError('')
      try {
        const url = buildApiUrl('/api/v1/integrations/freepbx/recordings-stats', { userId: selectedUserId, accountId: selectedAccountId })
        const { data } = await apiClient.get(url)
        if (cancelled) return
        setRecordingsStats({
          basePath: data?.data?.basePath || sshCfg?.ssh_base_path || '/var/spool/asterisk/monitor',
          fileCount: Number(data?.data?.fileCount) || 0,
          sizeMB: Number(data?.data?.sizeMB) || 0,
          firstDay: data?.data?.firstDay ?? null,
          lastDay: data?.data?.lastDay ?? null,
        })
      } catch (err: any) {
        if (cancelled) return
        const msg = err?.response?.data?.error || err?.response?.data?.message || err?.message || 'Failed to load folder stats'
        setRecordingsStats(null)
        setRecordingsStatsError(String(msg))
      } finally {
        if (!cancelled) setIsLoadingRecordingsStats(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [selectedUserId, accountSettings?.accountId, accountSettings?.freepbxSettings?.ssh_host, accountSettings?.freepbxSettings?.ssh_username, accountSettings?.freepbxSettings?.ssh_base_path, accountSettings?.freepbxSettings?.hasSshPassword, accountSettings?.freepbxSettings?.hasSshPrivateKey])

  const isResolvingPageAccess =
    status === 'loading'
    || isCurrentUserLoading
    || (status === 'authenticated' && !currentUser)
    || (!!currentUser && !isSuperAdmin(currentUser) && isPermsLoading)

  if (isResolvingPageAccess || isLoadingAccountSettings) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (status === 'unauthenticated') {
    redirect('/login')
  }
  if (!isSuperAdmin(currentUser) && !hasPermission(myPermissions, 'freepbx_integration.view')) {
    if (!isPermsLoading) redirect('/home')
    return null
  }
  if (accountSettingsError) {
    return (
      <DashboardLayout>
        <div className="page-header">
          <h1 className="page-title">FreePBX Integration</h1>
          <p className="page-subtitle">Unable to load account settings. Please refresh and try again.</p>
        </div>
      </DashboardLayout>
    )
  }

  const handleFieldChange = (key: string, value: string | number | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }
  const handleMysqlPasswordChange = (value: string) => {
    setForm((prev) => ({ ...prev, mysql_password: value, mysqlPasswordChanged: true }))
  }
  const handleClearMysqlPassword = () => {
    setForm((prev) => ({ ...prev, mysql_password: '', mysqlPasswordChanged: true, hasMysqlPassword: false }))
  }
  const handleSshPasswordChange = (value: string) => {
    setForm((prev) => ({ ...prev, ssh_password: value, sshPasswordChanged: true }))
  }
  const handleClearSshPassword = () => {
    setForm((prev) => ({ ...prev, ssh_password: '', sshPasswordChanged: true, hasSshPassword: false }))
  }
  const handleSshPrivateKeyChange = (value: string) => {
    setForm((prev) => ({ ...prev, ssh_private_key: value, sshPrivateKeyChanged: true }))
  }
  const handleClearSshPrivateKey = () => {
    setForm((prev) => ({ ...prev, ssh_private_key: '', sshPrivateKeyChanged: true, hasSshPrivateKey: false }))
  }
  const handleSshPassphraseChange = (value: string) => {
    setForm((prev) => ({ ...prev, ssh_passphrase: value, sshPassphraseChanged: true }))
  }

  const saveSettings = async (partial: Record<string, any>) => {
    const result = await saveAccountSettingsMutation.mutateAsync({ freepbxSettings: partial })
    queryClient.invalidateQueries({ queryKey: ['user'] })
    queryClient.invalidateQueries({ queryKey: ['freepbx-status'] })
    return result
  }

  const handleToggleEnabled = async (enabled: boolean) => {
    setForm((prev) => ({ ...prev, enabled }))
    try {
      await saveSettings({ enabled })
    } catch {
      setForm((prev) => ({ ...prev, enabled: !enabled }))
    }
  }

  const handleToggleCallsSync = async (callsSyncEnabled: boolean) => {
    const saved = accountSettings?.freepbxSettings
    const seedDefaults =
      callsSyncEnabled &&
      typeof saved?.call_history_include_inbound !== 'boolean' &&
      typeof saved?.call_history_include_outbound !== 'boolean' &&
      typeof saved?.call_history_include_internal !== 'boolean'

    setForm((prev) => ({
      ...prev,
      calls_sync_enabled: callsSyncEnabled,
      ...(seedDefaults
        ? {
            call_history_include_inbound: true,
            call_history_include_outbound: false,
            call_history_include_internal: false,
          }
        : {}),
    }))

    try {
      await saveSettings({
        calls_sync_enabled: callsSyncEnabled,
        ...(seedDefaults
          ? {
              call_history_include_inbound: true,
              call_history_include_outbound: false,
              call_history_include_internal: false,
            }
          : {}),
      })
    } catch {
      setForm((prev) => ({ ...prev, calls_sync_enabled: !callsSyncEnabled }))
    }
  }

  const handleToggleDirection = async (
    dir: 'inbound' | 'outbound' | 'internal',
    value: boolean
  ) => {
    const key = `call_history_include_${dir}` as
      | 'call_history_include_inbound'
      | 'call_history_include_outbound'
      | 'call_history_include_internal'
    setForm((prev) => ({ ...prev, [key]: value }))
    try {
      await saveSettings({ [key]: value })
    } catch {
      setForm((prev) => ({ ...prev, [key]: !value }))
    }
  }

  const handleSaveSsh = async () => {
    setIsSaving(true)
    try {
      const payload: Record<string, any> = {
        ssh_host: form.ssh_host,
        ssh_port: Number(form.ssh_port) || 22,
        ssh_username: form.ssh_username,
        ssh_base_path: form.ssh_base_path || '/var/spool/asterisk/monitor',
      }
      if (form.sshPasswordChanged) payload.ssh_password = form.ssh_password
      if (form.sshPrivateKeyChanged) payload.ssh_private_key = form.ssh_private_key
      if (form.sshPassphraseChanged) payload.ssh_passphrase = form.ssh_passphrase

      const result = await saveSettings(payload)
      setForm((prev) => ({
        ...prev,
        ssh_password: '', sshPasswordChanged: false,
        hasSshPassword: Boolean(form.ssh_password || result?.freepbxSettings?.hasSshPassword),
        ssh_private_key: '', sshPrivateKeyChanged: false,
        hasSshPrivateKey: Boolean(form.ssh_private_key || result?.freepbxSettings?.hasSshPrivateKey),
        ssh_passphrase: '', sshPassphraseChanged: false,
      }))
    } catch (error: any) {
      throw error
    } finally {
      setIsSaving(false)
    }
  }

  const handleSaveRetention = async () => {
    setRetentionSaving(true)
    setRetentionMsg(null)
    try {
      await saveSettings({
        ssh_base_path: form.ssh_base_path || '/var/spool/asterisk/monitor',
        retention_enabled: Boolean(form.retention_enabled),
        retention_days: Number(form.retention_days) || 30,
        retention_run_time: String(form.retention_run_time || '02:00'),
      })
      setRetentionMsg({ text: 'Retention settings saved.', type: 'success' })
      setTimeout(() => setRetentionMsg(null), 3000)
    } catch (error: any) {
      setRetentionMsg({ text: error.response?.data?.message || 'Failed to save.', type: 'error' })
    } finally {
      setRetentionSaving(false)
    }
  }

  const handleRunRetentionNow = async () => {
    if (!form.retention_enabled) {
      setRetentionMsg({ text: 'Enable Recording Retention first.', type: 'error' })
      return
    }
    const days = Number(form.retention_days) || 30
    const confirmed = window.confirm(
      `Delete FreePBX recordings older than ${days} day${days === 1 ? '' : 's'} on the server now?`
    )
    if (!confirmed) return

    setRetentionMsg(null)
    try {
      const result = await runRetentionNowMutation.mutateAsync()
      const candidateFiles = Number(result?.candidateFiles ?? 0)
      const markedCalls = Number(result?.markedCalls ?? 0)
      setRetentionMsg({
        text: `Retention run complete. Deleted ${candidateFiles.toLocaleString()} file${candidateFiles === 1 ? '' : 's'} on the PBX, marked ${markedCalls.toLocaleString()} call${markedCalls === 1 ? '' : 's'}.`,
        type: 'success',
      })
      setTimeout(() => setRetentionMsg(null), 5000)
    } catch (error: any) {
      setRetentionMsg({
        text: error?.response?.data?.message || error?.message || 'Failed to run retention.',
        type: 'error',
      })
    }
  }

  const openSshEditModal = async () => {
    setSshEditShowPassword(false)
    setSshEditShowKey(false)
    if (form.hasSshPassword && !form.sshPasswordChanged && !form.ssh_password) {
      try {
        const url = buildApiUrl('/api/v1/user/freepbx/ssh-password', { userId: selectedUserId, accountId: selectedAccountId })
        const { data } = await apiClient.get(url)
        const password = data?.data?.ssh_password
        if (typeof password === 'string' && password) {
          setForm((prev) => ({ ...prev, ssh_password: password }))
        }
      } catch { /* leave empty */ }
    }
    sshFormSnapshot.current = { ...form }
    setShowSshEdit(true)
  }

  const cancelSshEdit = () => {
    if (sshFormSnapshot.current) {
      setForm(sshFormSnapshot.current)
      sshFormSnapshot.current = null
    }
    setShowSshEdit(false)
  }

  const handleClearSshConnection = async () => {
    setIsSaving(true)
    try {
      await saveSettings({
        ssh_host: '',
        ssh_port: 22,
        ssh_username: '',
        ssh_password: '',
        ssh_private_key: '',
        ssh_passphrase: '',
      })
      setForm((prev) => ({
        ...prev,
        ssh_host: '',
        ssh_port: 22,
        ssh_username: '',
        ssh_password: '',
        sshPasswordChanged: false,
        hasSshPassword: false,
        ssh_private_key: '',
        sshPrivateKeyChanged: false,
        hasSshPrivateKey: false,
        ssh_passphrase: '',
        sshPassphraseChanged: false,
      }))
      setShowSshDeleteConfirm(false)
      setMessage('SSH connection removed.')
      setMessageType('success')
      sshFormSnapshot.current = null
    } catch (error: any) {
      const msg = error?.response?.data?.message || error?.response?.data?.error || error?.message || 'Failed to remove SSH connection.'
      setMessage(String(msg))
      setMessageType('error')
    } finally {
      setIsSaving(false)
    }
  }

  const handleManualSync = () => {
    setMessage('')
    syncMutation.mutate(undefined, {
      onSuccess: () => {
        setMessage('Manual sync started. New recordings will appear shortly.')
        setMessageType('success')
        queryClient.invalidateQueries({ queryKey: ['freepbx-status'] })
        queryClient.invalidateQueries({ queryKey: ['calls'] })
      },
      onError: (error: any) => {
        const msg = error.response?.data?.message || 'Failed to start sync.'
        setMessage(msg)
        setMessageType('error')
      },
      onSettled: () => { setTimeout(() => setMessage(''), 4000) },
    })
  }

  const handleSetupGraphql = async (name?: string, scopes?: string, tls?: boolean, port?: number) => {
    setSetupGraphqlMsg(null)
    try {
      const result = await setupGraphqlMutation.mutateAsync({ name, scopes, tls, port, userId: selectedUserId, accountId: selectedAccountId })
      setSetupGraphqlMsg({ text: `API application created. Client ID: ${result.client_id}`, type: 'success' })
      setShowNewAppForm(false)
      setNewAppName('wisecall')
      setNewAppScopes(DEFAULT_GQL_SCOPES)
      setNewAppTls(true)
      setNewAppPort('')
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.response?.data?.message || err?.message || 'Failed to setup API application.'
      setSetupGraphqlMsg({ text: String(msg), type: 'error' })
    }
  }

  const handleDeleteGraphqlApp = async (clientId: string) => {
    try {
      await deleteGraphqlAppMutation.mutateAsync({ client_id: clientId, userId: selectedUserId, accountId: selectedAccountId })
      setDeleteConfirmId(null)
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Failed to delete app.'
      setSetupGraphqlMsg({ text: String(msg), type: 'error' })
    }
  }

  const handleConnectGraphqlApp = async (clientId: string) => {
    try {
      await connectGraphqlAppMutation.mutateAsync({ client_id: clientId, userId: selectedUserId, accountId: selectedAccountId })
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Failed to connect to app.'
      setSetupGraphqlMsg({ text: String(msg), type: 'error' })
    }
  }

  const handleSetupMysqlCdr = async (username?: string, database?: string) => {
    setSetupMysqlMsg(null)
    try {
      const result = await setupMysqlCdrMutation.mutateAsync({ username, database, userId: selectedUserId, accountId: selectedAccountId })
      const modeLabel = result.live_access_mode === 'ssh_root' ? 'root SSH access' : 'SSH-backed MySQL access'
      const testStr = result.test_ok
        ? ` ${modeLabel} verified.`
        : ` ${modeLabel} could not be verified.`
      setSetupMysqlMsg({
        text: `MySQL CDR user created for SSH-backed access: ${result.mysql_username}@${result.mysql_host}.${testStr}`,
        type: result.test_ok ? 'success' : 'error',
      })
      setShowNewMysqlForm(false)
      setNewMysqlUsername('wisecall')
      setNewMysqlDatabase('asteriskcdrdb')
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.response?.data?.message || err?.message || 'Failed to setup MySQL CDR user.'
      setSetupMysqlMsg({ text: String(msg), type: 'error' })
    }
  }

  const openMysqlEditModal = async (user: string, host: string) => {
    const isActiveUser = user === form.mysql_username
    let password = ''
    if (isActiveUser && form.hasMysqlPassword) {
      try {
        const url = buildApiUrl('/api/v1/user/freepbx/mysql-password', { userId: selectedUserId, accountId: selectedAccountId })
        const { data } = await apiClient.get(url)
        password = data?.data?.mysql_password || ''
      } catch { /* leave empty */ }
    }
    setEditMysqlUser({
      user,
      host,
      port: String(form.mysql_port || 3306),
      database: form.mysql_database || 'asteriskcdrdb',
      password,
    })
    setEditMysqlShowPassword(false)
  }

  const handleDeleteMysqlUser = async (user: string, host: string) => {
    try {
      await deleteMysqlUserMutation.mutateAsync({ user, host, userId: selectedUserId, accountId: selectedAccountId })
      setDeleteMysqlConfirm(null)
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Failed to delete user.'
      setSetupMysqlMsg({ text: String(msg), type: 'error' })
    }
  }

  const handleConnectMysqlUser = async (user: string, host: string, password: string, port?: string, database?: string) => {
    try {
      await connectMysqlUserMutation.mutateAsync({ user, host, password, port: port ? Number(port) : 3306, database: database || 'asteriskcdrdb', userId: selectedUserId, accountId: selectedAccountId })
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Failed to connect to user.'
      setSetupMysqlMsg({ text: String(msg), type: 'error' })
    }
  }

  const graphqlStatus = form.graphql_client_id && form.hasGraphqlClientSecret
    ? 'connected'
    : form.graphql_client_id ? 'partial' : 'none'

  const mysqlStatus = form.mysql_username && form.hasMysqlPassword && form.mysql_host
    ? 'connected'
    : form.mysql_username ? 'partial' : 'none'

  const activeMysqlUser = mysqlUsersQuery.data?.active_mysql_user || form.mysql_username || ''
  const activeMysqlHostAliases = new Set(
    (mysqlUsersQuery.data?.active_mysql_host_aliases || [])
      .map((host) => String(host || '').trim().toLowerCase())
      .filter(Boolean)
  )
  const mysqlLiveAccessMode = mysqlUsersQuery.data?.live_access_mode || null
  const mysqlConnOk = mysqlUsersQuery.data?.active_connection_ok

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">FreePBX Integration</h1>
            <p className="page-subtitle">
              Connect your PBX recordings so they can be transcribed and analyzed alongside Twilio calls.
            </p>
          </div>
        </div>

        {message && (
          <div className={`toast-message ${messageType}`}>{message}</div>
        )}

        <div>

          {/* Card 1: Integration Status */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Integration Status</div>
            </div>
            <div className="status-toggles">
              <div className="status-toggle-row">
                <label className="toggle-control">
                  <input
                    type="checkbox"
                    checked={form.enabled}
                    onChange={(e) => handleToggleEnabled(e.target.checked)}
                  />
                  <span className="toggle-slider" />
                  <span className="toggle-label">FreePBX Integration</span>
                </label>
                <span className="toggle-state">{form.enabled ? 'Enabled' : 'Disabled'}</span>
              </div>
              <div className="status-toggle-row">
                <label className={`toggle-control${!form.enabled ? ' toggle-disabled' : ''}`}>
                  <input
                    type="checkbox"
                    checked={form.calls_sync_enabled ?? false}
                    onChange={(e) => handleToggleCallsSync(e.target.checked)}
                    disabled={!form.enabled}
                  />
                  <span className="toggle-slider" />
                  <span className="toggle-label">Interactions sync with AI analysis</span>
                </label>
                <span className="toggle-state">{(form.calls_sync_enabled ?? false) && form.enabled ? 'Enabled' : 'Disabled'}</span>
              </div>
              {form.enabled && (form.calls_sync_enabled ?? false) && (
                <div className="direction-toggles">
                  <div className="direction-toggles-label">
                    Sync these call directions to the AI Interactions page:
                  </div>
                  <div className="status-toggle-row direction-toggle-row">
                    <label className={`toggle-control${!canEdit ? ' toggle-disabled' : ''}`}>
                      <input
                        type="checkbox"
                        checked={form.call_history_include_inbound ?? true}
                        onChange={(e) => handleToggleDirection('inbound', e.target.checked)}
                        disabled={!canEdit}
                      />
                      <span className="toggle-slider" />
                      <span className="toggle-label">Inbound</span>
                    </label>
                    <span className="toggle-state">{form.call_history_include_inbound ? 'Enabled' : 'Disabled'}</span>
                  </div>
                  <div className="status-toggle-row direction-toggle-row">
                    <label className={`toggle-control${!canEdit ? ' toggle-disabled' : ''}`}>
                      <input
                        type="checkbox"
                        checked={form.call_history_include_outbound ?? false}
                        onChange={(e) => handleToggleDirection('outbound', e.target.checked)}
                        disabled={!canEdit}
                      />
                      <span className="toggle-slider" />
                      <span className="toggle-label">Outbound</span>
                    </label>
                    <span className="toggle-state">{form.call_history_include_outbound ? 'Enabled' : 'Disabled'}</span>
                  </div>
                  <div className="status-toggle-row direction-toggle-row">
                    <label className={`toggle-control${!canEdit ? ' toggle-disabled' : ''}`}>
                      <input
                        type="checkbox"
                        checked={form.call_history_include_internal ?? false}
                        onChange={(e) => handleToggleDirection('internal', e.target.checked)}
                        disabled={!canEdit}
                      />
                      <span className="toggle-slider" />
                      <span className="toggle-label">Internal</span>
                    </label>
                    <span className="toggle-state">{form.call_history_include_internal ? 'Enabled' : 'Disabled'}</span>
                  </div>
                </div>
              )}
            </div>
            <div className="card-hint">
              FreePBX Integration enables SSH, extensions, recordings, and certificates.
              Interactions sync connects FreePBX CDRs to the Interactions page with AI transcription and analysis.
              {accountSettings?.freepbxSettings?.integration_date && (
                <>
                  {' '}Syncing calls from {new Date(accountSettings.freepbxSettings.integration_date).toLocaleDateString()} onwards.
                  Disabling and re-enabling resets this date.
                </>
              )}
            </div>
          </div>

          {/* Card 2: SSH Connection */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <div className="card-title">SSH Connection</div>
              </div>
              <div className="card-actions">
                {canEdit && (
                  <button
                    type="button"
                    className={`primary-btn${hasSshCreds ? ' btn-muted' : ''}`}
                    disabled={hasSshCreds}
                    onClick={() => { sshFormSnapshot.current = { ...form }; setShowSshEdit(true); setSshEditShowPassword(false); setSshEditShowKey(false) }}
                  >
                    New
                  </button>
                )}
              </div>
            </div>
            <div className="card-hint card-desc">
              Primary connection to your FreePBX server. Used for recording download/upload, auto-provisioning, and live extension status.
            </div>

            {/* SSH Edit modal */}
            {showSshEdit && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) cancelSshEdit() }}>
                <div className="modal modal-wide">
                  <h3 className="modal-title">{hasSshCreds ? 'Edit SSH Connection' : 'New SSH Connection'}</h3>
                  <div className="modal-field">
                    <label>Host</label>
                    <input type="text" className="text-input" placeholder="pbx.example.com" value={form.ssh_host} onChange={(e) => handleFieldChange('ssh_host', e.target.value)} />
                  </div>
                  <div className="modal-field-row">
                    <div className="modal-field" style={{ flex: 1 }}>
                      <label>Port</label>
                      <input type="number" className="text-input" min={1} max={65535} value={form.ssh_port} onChange={(e) => handleFieldChange('ssh_port', parseInt(e.target.value, 10))} />
                    </div>
                    <div className="modal-field" style={{ flex: 1 }}>
                      <label>Username</label>
                      <input type="text" className="text-input" placeholder="root" value={form.ssh_username} onChange={(e) => handleFieldChange('ssh_username', e.target.value)} />
                    </div>
                  </div>
                  <div className="modal-field">
                    <label>Password</label>
                    <div className="password-input-wrap">
                      <input
                        type={sshEditShowPassword ? 'text' : 'password'}
                        className="text-input password-input"
                        placeholder={form.hasSshPassword && !form.sshPasswordChanged ? '••••••••' : 'Enter SSH password'}
                        value={form.ssh_password}
                        onChange={(e) => handleSshPasswordChange(e.target.value)}
                      />
                      <button type="button" className="eye-toggle" onClick={() => setSshEditShowPassword((p) => !p)} title={sshEditShowPassword ? 'Hide' : 'Show'}>
                        {sshEditShowPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {form.hasSshPassword && !form.sshPasswordChanged && (
                      <button type="button" className="link-btn" onClick={handleClearSshPassword}>Clear saved password</button>
                    )}
                  </div>
                  <div className="modal-field">
                    <label>Private Key</label>
                    <textarea
                      className="text-input"
                      rows={3}
                      placeholder={form.hasSshPrivateKey && !form.sshPrivateKeyChanged ? '••••••••' : 'Paste private key (PEM)'}
                      value={form.ssh_private_key}
                      onChange={(e) => handleSshPrivateKeyChange(e.target.value)}
                    />
                    {form.hasSshPrivateKey && !form.sshPrivateKeyChanged && (
                      <button type="button" className="link-btn" onClick={handleClearSshPrivateKey}>Clear saved key</button>
                    )}
                  </div>
                  <div className="modal-field">
                    <label>Key Passphrase (optional)</label>
                    <input type="password" className="text-input" placeholder="Enter passphrase" value={form.ssh_passphrase} onChange={(e) => handleSshPassphraseChange(e.target.value)} />
                  </div>
                  <div className="field-hint">Use either password or private key. Root access is required for auto-setup features.</div>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={cancelSshEdit}>Cancel</button>
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={isSaving || !form.ssh_host || !form.ssh_username}
                      onClick={async () => {
                        try {
                          await handleSaveSsh()
                          sshFormSnapshot.current = null
                          setShowSshEdit(false)
                        } catch { /* stays open on error */ }
                      }}
                    >
                      {isSaving ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* SSH Delete confirmation modal */}
            {showSshDeleteConfirm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowSshDeleteConfirm(false) }}>
                <div className="modal">
                  <h3 className="modal-title">Remove SSH Connection</h3>
                  <p className="modal-body">Are you sure you want to remove the SSH connection to <strong>{form.ssh_host}</strong>? API and MySQL auto-setup features depend on SSH.</p>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => setShowSshDeleteConfirm(false)}>Cancel</button>
                    <button type="button" className="modal-danger-btn" onClick={() => { void handleClearSshConnection() }} disabled={isSaving}>{isSaving ? 'Removing...' : 'Remove'}</button>
                  </div>
                </div>
              </div>
            )}

            {hasSshCreds ? (<>
              <div className="table-wrap">
                <table className="apps-table">
                  <thead>
                    <tr>
                      <th>Host</th>
                      <th>Port</th>
                      <th>Username</th>
                      <th>Auth</th>
                      <th>Status</th>
                      <th className="actions-th">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="name-cell">{form.ssh_host}</td>
                      <td>{form.ssh_port}</td>
                      <td>{form.ssh_username}</td>
                      <td>{form.hasSshPassword && form.hasSshPrivateKey ? 'Password + Key' : form.hasSshPrivateKey ? 'Private Key' : 'Password'}</td>
                      <td>
                        {sshStatusQuery.isLoading
                          ? <span className="status-badge status-disconnected">Checking...</span>
                          : sshStatusQuery.data?.ok === true
                            ? <span className="status-badge status-connected">Connected</span>
                            : sshStatusQuery.data?.ok === false
                              ? <span className="status-badge status-error">Unreachable</span>
                              : <span className="status-badge status-disconnected">Unknown</span>
                        }
                      </td>
                      <td className="actions-cell">
                        {canEdit && <button type="button" className="icon-action" onClick={openSshEditModal} title="Edit connection"><PenSquare size={13} /></button>}
                        {canEdit && !form.enabled && <button type="button" className="icon-action delete" onClick={() => setShowSshDeleteConfirm(true)} title="Remove connection"><Trash size={13} /></button>}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="card-footer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>
                    <span className="footer-label">PBX Timezone:</span>{' '}
                    {pbxTzQuery.isLoading
                      ? 'Detecting...'
                      : pbxTzQuery.data?.timezone
                        ? <>{pbxTzQuery.data.timezone} <span style={{ color: '#a8a5a0', fontSize: 11 }}>(auto-detected)</span></>
                        : <span style={{ color: '#a8a5a0' }}>Unknown</span>
                    }
                  </span>
                  <span>
                    <span className="footer-label">CDR Storage:</span>{' '}
                    {cdrTzQuery.isLoading
                      ? 'Detecting...'
                      : cdrTzQuery.data?.timezone
                        ? <>{cdrTzQuery.data.timezone} <span style={{ color: '#a8a5a0', fontSize: 11 }}>(detected from PBX database — WiseCall converts call times from this)</span></>
                        : <span style={{ color: '#a8a5a0' }}>Unknown</span>
                    }
                  </span>
                </span>
                <button
                  type="button"
                  className="ghost-btn"
                  style={{ fontSize: 12, padding: '4px 10px' }}
                  onClick={() => {
                    setSelectedTz(pbxTzQuery.data?.timezone || 'America/New_York')
                    setShowTzChange(true)
                  }}
                  disabled={!pbxTzQuery.data?.timezone}
                >
                  Change
                </button>
              </div>

              {showTzChange && (
                <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowTzChange(false) }}>
                  <div className="modal">
                    <h3 className="modal-title">Change PBX Timezone</h3>
                    <div className="modal-field">
                      <label>Timezone</label>
                      <select className="text-input" value={selectedTz} onChange={(e) => setSelectedTz(e.target.value)}>
                        {[
                          'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
                          'America/Anchorage', 'America/Phoenix', 'America/Toronto', 'America/Vancouver',
                          'Pacific/Honolulu', 'America/Mexico_City', 'America/Sao_Paulo', 'America/Buenos_Aires',
                          'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Rome', 'Europe/Madrid',
                          'Europe/Moscow', 'Europe/Istanbul', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok',
                          'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul',
                          'Australia/Sydney', 'Australia/Melbourne', 'Pacific/Auckland', 'UTC',
                        ].map((tz) => (
                          <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field-hint" style={{ marginTop: 8, marginBottom: 8, color: '#b9382c' }}>
                      This changes the system timezone on the PBX server. All future CDR timestamps will use this timezone.
                      Existing call records in WiseCall are not affected.
                    </div>
                    <div className="modal-actions">
                      <button type="button" className="ghost-btn" onClick={() => setShowTzChange(false)}>Cancel</button>
                      <button
                        type="button"
                        className="primary-btn"
                        disabled={setPbxTzMutation.isPending || selectedTz === pbxTzQuery.data?.timezone}
                        onClick={async () => {
                          try {
                            await setPbxTzMutation.mutateAsync({ timezone: selectedTz, userId: selectedUserId, accountId: selectedAccountId })
                            setShowTzChange(false)
                          } catch (err: any) {
                            alert(err?.response?.data?.error || err?.message || 'Failed to set timezone.')
                          }
                        }}
                      >
                        {setPbxTzMutation.isPending ? 'Setting...' : 'Set Timezone'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>) : (
              <div className="card-hint">No SSH connection configured. Click &quot;New&quot; to set up your FreePBX server connection.</div>
            )}
          </div>

          {/* Card 2b: SSL Certificates */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <div className="card-title">SSL Certificates</div>
              </div>
              <div className="card-actions">
                {pbxPortsQuery.data && (
                  <div className="port-badges">
                    {pbxPortsQuery.data.http_port && <span className="port-badge">HTTP: {pbxPortsQuery.data.http_port}</span>}
                    {pbxPortsQuery.data.https_port && <span className="port-badge port-badge-secure">HTTPS: {pbxPortsQuery.data.https_port}</span>}
                  </div>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => { setNewCertName(form.ssh_host || ''); setShowNewCertForm(true) }}
                    disabled={!hasSshCreds}
                    title={!hasSshCreds ? 'Save SSH credentials first' : undefined}
                  >
                    New
                  </button>
                )}
              </div>
            </div>
            <div className="card-hint card-desc">
              Manage SSL certificates on FreePBX for HTTPS API connections. Detected listening ports are shown above.
            </div>

            {showNewCertForm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowNewCertForm(false) }}>
                <div className="modal">
                  <h3 className="modal-title">New Self-Signed Certificate</h3>
                  <div className="modal-field">
                    <label>Certificate Name</label>
                    <input type="text" className="text-input" value={newCertName} onChange={(e) => setNewCertName(e.target.value)} placeholder={form.ssh_host || 'e.g. pbx-ip-address'} />
                    <div className="field-hint">Typically the PBX IP address. Used as Common Name (CN).</div>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => { setShowNewCertForm(false); setNewCertName('') }}>Cancel</button>
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={async () => {
                        try {
                          await generateCertMutation.mutateAsync({ name: newCertName || undefined, userId: selectedUserId, accountId: selectedAccountId })
                          setShowNewCertForm(false)
                          setNewCertName('')
                        } catch (err: any) {
                          alert(err?.response?.data?.error || err?.message || 'Failed to generate certificate.')
                        }
                      }}
                      disabled={generateCertMutation.isPending}
                    >
                      {generateCertMutation.isPending ? 'Generating...' : 'Generate'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {deleteCertConfirm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setDeleteCertConfirm(null) }}>
                <div className="modal">
                  <h3 className="modal-title">Delete Certificate</h3>
                  <p className="modal-body">Are you sure you want to delete <strong>{deleteCertConfirm.basename}</strong>? If this certificate is used for HTTPS, the connection may break.</p>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => setDeleteCertConfirm(null)}>Cancel</button>
                    <button
                      type="button"
                      className="modal-danger-btn"
                      onClick={async () => {
                        try {
                          await deleteCertMutation.mutateAsync({ cid: deleteCertConfirm.cid, userId: selectedUserId, accountId: selectedAccountId })
                          setDeleteCertConfirm(null)
                        } catch (err: any) {
                          alert(err?.response?.data?.error || err?.message || 'Failed to delete certificate.')
                        }
                      }}
                      disabled={deleteCertMutation.isPending}
                    >
                      {deleteCertMutation.isPending ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {setDefaultConfirm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setSetDefaultConfirm(null) }}>
                <div className="modal">
                  <h3 className="modal-title">Set Default Certificate</h3>
                  <p className="modal-body">Set <strong>{setDefaultConfirm.basename}</strong> as the default certificate? This will reload Apache to apply the change.</p>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => setSetDefaultConfirm(null)}>Cancel</button>
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={async () => {
                        try {
                          await setDefaultCertMutation.mutateAsync({ cid: setDefaultConfirm.cid, userId: selectedUserId, accountId: selectedAccountId })
                          setSetDefaultConfirm(null)
                        } catch (err: any) {
                          alert(err?.response?.data?.error || err?.message || 'Failed to set default certificate.')
                        }
                      }}
                      disabled={setDefaultCertMutation.isPending}
                    >
                      {setDefaultCertMutation.isPending ? 'Setting...' : 'Set Default'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {hasSshCreds && (
              <div className="gql-apps-section">
                {certsQuery.isLoading && <div className="card-hint">Loading certificates from FreePBX...</div>}
                {certsQuery.error && <div className="text-error card-hint">Failed to load certificates.</div>}
                {certsQuery.data && certsQuery.data.certs.length === 0 && <div className="card-hint">No certificates found on this PBX.</div>}
                {certsQuery.data && certsQuery.data.certs.length > 0 && (
                  <div className="table-wrap">
                    <table className="apps-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Type</th>
                          <th>Issuer</th>
                          <th>Expires</th>
                          <th>Status</th>
                          <th className="actions-th">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {certsQuery.data.certs.map((cert) => {
                          const isLE = cert.type === 'le'
                          return (
                            <tr key={cert.cid}>
                              <td className="name-cell">{cert.basename || '\u2014'}</td>
                              <td>
                                <span className={`status-badge ${isLE ? 'status-le' : 'status-ss'}`}>
                                  {cert.typeLabel}
                                </span>
                              </td>
                              <td>{cert.issuer || '\u2014'}</td>
                              <td>{cert.validTo ? new Date(cert.validTo).toLocaleDateString() : '\u2014'}</td>
                              <td>
                                {cert.isDefault
                                  ? <span className="status-badge status-connected">Default</span>
                                  : <span className="status-badge status-disconnected">—</span>
                                }
                              </td>
                              <td className="actions-cell">
                                {canEdit && !cert.isDefault && !isLE && (
                                  <button
                                    type="button"
                                    className="icon-action connect"
                                    onClick={() => setSetDefaultConfirm({ cid: cert.cid, basename: cert.basename })}
                                    disabled={setDefaultCertMutation.isPending}
                                    title="Set as default certificate"
                                  >
                                    <Star size={13} />
                                  </button>
                                )}
                                {canEdit && !cert.isDefault && !isLE && (
                                  <button
                                    type="button"
                                    className="icon-action delete"
                                    onClick={() => setDeleteCertConfirm({ cid: cert.cid, basename: cert.basename })}
                                    disabled={deleteCertMutation.isPending}
                                    title="Delete this certificate"
                                  >
                                    <Trash size={13} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            {!hasSshCreds && (
              <div className="card-hint">Save SSH credentials above to manage certificates.</div>
            )}
          </div>

          {/* Card 3: GraphQL / REST API */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <div className="card-title">GraphQL / REST API</div>
              </div>
              <div className="card-actions">
                {canEdit && (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => setShowNewAppForm(true)}
                    disabled={!hasSshCreds}
                    title={!hasSshCreds ? 'Save SSH credentials first' : undefined}
                  >
                    New
                  </button>
                )}
              </div>
            </div>
            <div className="card-hint card-desc">
              OAuth2 credentials for GraphQL and REST API access. Used by Extensions, Inbound Routes, Announcements, and more.
            </div>
            {setupGraphqlMsg && (
              <div className={`inline-msg ${setupGraphqlMsg.type}`}>{setupGraphqlMsg.text}</div>
            )}
            {!hasSshCreds && graphqlStatus === 'none' && (
              <div className="card-hint">Save SSH credentials above to enable auto-setup.</div>
            )}

            {/* New App modal */}
            {showNewAppForm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowNewAppForm(false) }}>
                <div className="modal">
                  <h3 className="modal-title">New API Application</h3>
                  <div className="modal-field">
                    <label>Name</label>
                    <input type="text" className="text-input" value={newAppName} onChange={(e) => setNewAppName(e.target.value)} placeholder="wisecall" />
                  </div>
                  <div className="modal-field">
                    <label>Scopes</label>
                    <textarea className="text-input scopes-textarea" value={newAppScopes} onChange={(e) => setNewAppScopes(e.target.value)} rows={4} />
                    <div className="field-hint">Space-separated scopes. All scopes are pre-filled by default.</div>
                  </div>
                  <div className="modal-field">
                    <label>Port</label>
                    <input type="text" className="text-input" value={newAppPort} onChange={(e) => setNewAppPort(e.target.value.replace(/[^0-9]/g, ''))} placeholder={String(newAppTls ? (pbxPortsQuery.data?.https_port || 443) : (pbxPortsQuery.data?.http_port || 80))} />
                    <div className="field-hint">Leave blank for default ({newAppTls ? (pbxPortsQuery.data?.https_port || 443) : (pbxPortsQuery.data?.http_port || 80)}).{pbxPortsQuery.data && (pbxPortsQuery.data.http_port || pbxPortsQuery.data.https_port) ? ' Auto-detected from PBX.' : ''}</div>
                  </div>
                  <div className="check-row" onClick={() => setNewAppTls((p) => !p)} style={{ cursor: 'pointer' }}>
                    <button type="button" className="icon-action bulk-check">
                      {newAppTls ? <CheckSquare2 size={16} /> : <Square size={16} />}
                    </button>
                    <span>Use HTTPS</span>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => { setShowNewAppForm(false); setNewAppName('wisecall'); setNewAppScopes(DEFAULT_GQL_SCOPES); setNewAppTls(true); setNewAppPort('') }}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={() => handleSetupGraphql(newAppName, newAppScopes, newAppTls, newAppPort ? Number(newAppPort) : (newAppTls ? (pbxPortsQuery.data?.https_port || undefined) : (pbxPortsQuery.data?.http_port || undefined)))} disabled={setupGraphqlMutation.isPending || !newAppName.trim()}>
                      {setupGraphqlMutation.isPending ? 'Creating...' : 'Create'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Delete confirmation modal */}
            {deleteConfirmId && (() => {
              const appToDelete = gqlAppsQuery.data?.apps?.find((a) => a.client_id === deleteConfirmId)
              return (
                <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setDeleteConfirmId(null) }}>
                  <div className="modal">
                    <h3 className="modal-title">Delete Application</h3>
                    <p className="modal-body">Are you sure you want to delete <strong>{appToDelete?.name || 'this app'}</strong>?{deleteConfirmId === form.graphql_client_id && ' This is the currently connected app.'}</p>
                    <div className="modal-actions">
                      <button type="button" className="ghost-btn" onClick={() => setDeleteConfirmId(null)}>Cancel</button>
                      <button type="button" className="modal-danger-btn" onClick={() => handleDeleteGraphqlApp(deleteConfirmId)} disabled={deleteGraphqlAppMutation.isPending}>
                        {deleteGraphqlAppMutation.isPending ? 'Deleting...' : 'Delete'}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })()}

            {/* Edit App modal */}
            {editApp && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) { setEditApp(null); setEditShowSecret(false) } }}>
                <div className="modal">
                  <h3 className="modal-title">Edit Connection Settings</h3>
                  <div className="modal-field">
                    <label>Client ID</label>
                    <input type="text" className="text-input" value={editApp.client_id} readOnly style={{ opacity: 0.6, cursor: 'default' }} />
                  </div>
                  <div className="modal-field">
                    <label>Host</label>
                    <input type="text" className="text-input" value="127.0.0.1" readOnly style={{ opacity: 0.6, cursor: 'default' }} />
                    <div className="field-hint">WiseCall reaches MySQL through the SSH session and connects on the PBX loopback interface.</div>
                  </div>
                  <div className="modal-field">
                    <label>Port</label>
                    <input type="text" className="text-input" placeholder="443" value={editApp.port} onChange={(e) => setEditApp((prev) => prev ? { ...prev, port: e.target.value.replace(/[^0-9]/g, '') } : prev)} />
                  </div>
                  <div
                    className="modal-field check-row"
                    onClick={() => setEditApp((prev) => prev ? { ...prev, tls: !prev.tls } : prev)}
                  >
                    <button type="button" className={`icon-action bulk-check ${editApp.tls ? 'bulk-check-selected' : ''}`}>
                      {editApp.tls ? <CheckSquare2 size={15} /> : <Square size={15} />}
                    </button>
                    <span>Use HTTPS</span>
                  </div>
                  <div className="modal-field">
                    <label>Client Secret</label>
                    <div className="password-input-wrap">
                      <input
                        type={editShowSecret ? 'text' : 'password'}
                        className="text-input password-input"
                        value={editApp.secret}
                        readOnly
                        style={{ opacity: 0.6, cursor: 'default' }}
                      />
                      <button type="button" className="eye-toggle" onClick={() => setEditShowSecret((p) => !p)} title={editShowSecret ? 'Hide' : 'Show'}>
                        {editShowSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <div className="field-hint">Read-only. To change credentials, delete this app and create a new one.</div>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => { setEditApp(null); setEditShowSecret(false) }}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={async () => {
                      try {
                        const editPort = editApp.port ? Number(editApp.port) : (editApp.tls ? 443 : 80)
                        await connectGraphqlAppMutation.mutateAsync({ client_id: editApp.client_id, tls: editApp.tls, port: editPort, userId: selectedUserId, accountId: selectedAccountId })
                        setForm((prev) => ({
                          ...prev,
                          graphql_client_id: editApp.client_id,
                          graphql_host: form.ssh_host || '',
                          graphql_port: String(editPort),
                          graphql_tls: editApp.tls,
                        }))
                        setEditApp(null)
                        setEditShowSecret(false)
                      } catch (err: any) {
                        setSetupGraphqlMsg({ text: err?.response?.data?.error || err?.message || 'Failed to save.', type: 'error' })
                      }
                    }} disabled={connectGraphqlAppMutation.isPending}>
                      {connectGraphqlAppMutation.isPending ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {hasSshCreds && (
              <div className="gql-apps-section">
                {gqlAppsQuery.isLoading && <div className="card-hint">Loading apps from FreePBX...</div>}
                {gqlAppsQuery.error && <div className="text-error card-hint">Failed to load apps.</div>}
                {gqlAppsQuery.data && gqlAppsQuery.data.apps.length === 0 && <div className="card-hint">No API applications found on this PBX.</div>}
                {gqlAppsQuery.data && gqlAppsQuery.data.apps.length > 0 && (
                  <div className="table-wrap">
                    <table className="apps-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Client ID</th>
                          <th>Scopes</th>
                          <th>Status</th>
                          <th className="actions-th">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {gqlAppsQuery.data.apps.map((app) => {
                          const isActive = app.client_id === form.graphql_client_id
                          const connOk = gqlAppsQuery.data?.active_connection_ok
                          return (
                            <tr key={app.client_id}>
                              <td className="name-cell">{app.name || '\u2014'}</td>
                              <td><code className="client-id-code">{app.client_id.substring(0, 20)}...</code></td>
                              <td className="scopes-cell">{app.allowed_scopes || '\u2014'}</td>
                              <td>
                                {isActive
                                  ? (connOk === true
                                    ? <span className="status-badge status-connected">Connected</span>
                                    : connOk === false
                                      ? <span className="status-badge status-error">Unreachable</span>
                                      : <span className="status-badge status-connected">Connected</span>)
                                  : <span className="status-badge status-disconnected">Not connected</span>
                                }
                              </td>
                              <td className="actions-cell">
                                {canEdit && !isActive && (
                                  <button
                                    type="button"
                                    className="icon-action connect"
                                    onClick={() => handleConnectGraphqlApp(app.client_id)}
                                    disabled={connectGraphqlAppMutation.isPending}
                                    title="Connect to this app"
                                  >
                                    <Link2 size={13} />
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    className="icon-action"
                                    onClick={() => {
                                      setEditApp({
                                        client_id: app.client_id,
                                        name: app.name || '',
                                        host: form.graphql_host,
                                        port: form.graphql_port,
                                        tls: form.graphql_tls,
                                        secret: app.client_secret || '',
                                      })
                                      setEditShowSecret(false)
                                    }}
                                    title="Edit connection settings"
                                  >
                                    <PenSquare size={13} />
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    className="icon-action delete"
                                    onClick={() => setDeleteConfirmId(app.client_id)}
                                    disabled={deleteGraphqlAppMutation.isPending}
                                    title="Delete this app"
                                  >
                                    <Trash size={13} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Card 4: MySQL CDR Access */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <div className="card-title">MySQL CDR Access</div>
              </div>
              <div className="card-actions">
                {canEdit && (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => setShowNewMysqlForm(true)}
                    disabled={!hasSshCreds}
                    title={!hasSshCreds ? 'Save SSH credentials first' : undefined}
                  >
                    New
                  </button>
                )}
              </div>
            </div>
            <div className="card-hint card-desc">
              Connects to FreePBX&apos;s Call Detail Records database for richer call history.
            </div>
            {setupMysqlMsg && (
              <div className={`inline-msg ${setupMysqlMsg.type}`}>{setupMysqlMsg.text}</div>
            )}
            {!hasSshCreds && mysqlStatus === 'none' && (
              <div className="card-hint">Save SSH credentials above to enable auto-setup.</div>
            )}

            {/* New MySQL User modal */}
            {showNewMysqlForm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowNewMysqlForm(false) }}>
                <div className="modal">
                  <h3 className="modal-title">New MySQL CDR User</h3>
                  <div className="modal-field">
                    <label>Username</label>
                    <input type="text" className="text-input" value={newMysqlUsername} onChange={(e) => setNewMysqlUsername(e.target.value)} placeholder="wisecall" />
                  </div>
                  <div className="modal-field">
                    <label>Database</label>
                    <input type="text" className="text-input" value={newMysqlDatabase} onChange={(e) => setNewMysqlDatabase(e.target.value)} placeholder="asteriskcdrdb" />
                    <div className="field-hint">Password is auto-generated and saved automatically.</div>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => { setShowNewMysqlForm(false); setNewMysqlUsername('wisecall'); setNewMysqlDatabase('asteriskcdrdb') }}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={() => handleSetupMysqlCdr(newMysqlUsername, newMysqlDatabase)} disabled={setupMysqlCdrMutation.isPending || !newMysqlUsername.trim()}>
                      {setupMysqlCdrMutation.isPending ? 'Creating...' : 'Create'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Delete MySQL User confirmation modal */}
            {deleteMysqlConfirm && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setDeleteMysqlConfirm(null) }}>
                <div className="modal">
                  <h3 className="modal-title">Delete MySQL User</h3>
                  <p className="modal-body">Are you sure you want to delete <strong>{deleteMysqlConfirm.user}@{deleteMysqlConfirm.host}</strong>?{deleteMysqlConfirm.user === form.mysql_username && ' This is the currently connected user.'}</p>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => setDeleteMysqlConfirm(null)}>Cancel</button>
                    <button type="button" className="modal-danger-btn" onClick={() => handleDeleteMysqlUser(deleteMysqlConfirm.user, deleteMysqlConfirm.host)} disabled={deleteMysqlUserMutation.isPending}>
                      {deleteMysqlUserMutation.isPending ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Edit/Connect MySQL User modal */}
            {editMysqlUser && (
              <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) { setEditMysqlUser(null); setEditMysqlShowPassword(false) } }}>
                <div className="modal">
                  <h3 className="modal-title">Connect to MySQL User</h3>
                  <div className="modal-field">
                    <label>Username</label>
                    <input type="text" className="text-input" value={editMysqlUser.user} readOnly style={{ opacity: 0.6, cursor: 'default' }} />
                  </div>
                  <div className="modal-field">
                    <label>Host</label>
                    <input type="text" className="text-input" value={form.ssh_host || ''} readOnly style={{ opacity: 0.6, cursor: 'default' }} />
                    <div className="field-hint">Uses the SSH host address.</div>
                  </div>
                  <div className="modal-field">
                    <label>Port</label>
                    <input type="text" className="text-input" placeholder="3306" value={editMysqlUser.port} onChange={(e) => setEditMysqlUser((prev) => prev ? { ...prev, port: e.target.value.replace(/[^0-9]/g, '') } : prev)} />
                  </div>
                  <div className="modal-field">
                    <label>Database</label>
                    <input type="text" className="text-input" placeholder="asteriskcdrdb" value={editMysqlUser.database} onChange={(e) => setEditMysqlUser((prev) => prev ? { ...prev, database: e.target.value } : prev)} />
                  </div>
                  <div className="modal-field">
                    <label>Password</label>
                    <div className="password-input-wrap">
                      <input
                        type={editMysqlShowPassword ? 'text' : 'password'}
                        className="text-input password-input"
                        placeholder={editMysqlUser.user === form.mysql_username && form.hasMysqlPassword ? '••••••••••••••••' : 'Enter password'}
                        value={editMysqlUser.password}
                        onChange={(e) => setEditMysqlUser((prev) => prev ? { ...prev, password: e.target.value } : prev)}
                      />
                      <button type="button" className="eye-toggle" onClick={() => setEditMysqlShowPassword((p) => !p)} title={editMysqlShowPassword ? 'Hide' : 'Show'}>
                        {editMysqlShowPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <div className="field-hint">MySQL passwords are hashed on the server and cannot be retrieved. Enter the known password to connect.</div>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={() => { setEditMysqlUser(null); setEditMysqlShowPassword(false) }}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={() => {
                      if (!editMysqlUser.password && editMysqlUser.user === form.mysql_username) {
                        const updates: Record<string, any> = {}
                        if (editMysqlUser.port !== String(form.mysql_port)) updates.mysql_port = editMysqlUser.port ? Number(editMysqlUser.port) : 3306
                        if (editMysqlUser.database !== form.mysql_database) updates.mysql_database = editMysqlUser.database
                        if (Object.keys(updates).length) setForm((prev) => ({ ...prev, ...updates }))
                        setEditMysqlUser(null)
                        setEditMysqlShowPassword(false)
                      } else if (editMysqlUser.password) {
                        handleConnectMysqlUser(editMysqlUser.user, editMysqlUser.host, editMysqlUser.password, editMysqlUser.port, editMysqlUser.database)
                        setEditMysqlUser(null)
                        setEditMysqlShowPassword(false)
                      }
                    }} disabled={!editMysqlUser.password && editMysqlUser.user !== form.mysql_username}>
                      Save
                    </button>
                  </div>
                </div>
              </div>
            )}

            {hasSshCreds && (
              <div className="gql-apps-section">
                {mysqlUsersQuery.isLoading && <div className="card-hint">Loading users from FreePBX...</div>}
                {mysqlUsersQuery.error && <div className="text-error card-hint">Failed to load users.</div>}
                {mysqlUsersQuery.data && mysqlUsersQuery.data.users.length === 0 && <div className="card-hint">No non-system MySQL users found on this PBX.</div>}
                {mysqlUsersQuery.data && mysqlUsersQuery.data.users.length > 0 && (
                  <div className="table-wrap">
                    <table className="apps-table">
                      <thead>
                        <tr>
                          <th>Username</th>
                          <th>Host</th>
                          <th>Status</th>
                          <th className="actions-th">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => { return mysqlUsersQuery.data.users.map((u, i) => {
                          const normalizedHost = String(u.host || '').trim().toLowerCase()
                          const matchesSavedUser = mysqlStatus === 'connected' && u.user === activeMysqlUser
                          const matchesSavedHost = activeMysqlHostAliases.has(normalizedHost)
                          const isLoopbackHost = SSH_MYSQL_LOOPBACK_HOSTS.has(normalizedHost)
                          const isActive = matchesSavedUser && (
                            matchesSavedHost
                            || (mysqlLiveAccessMode === 'ssh_root' && isLoopbackHost)
                          )
                          const isProtected = ['freepbxuser', 'asteriskuser'].includes(u.user)
                          return (
                            <tr key={`${u.user}-${u.host}-${i}`}>
                              <td className="name-cell">{u.user}{isProtected && <span className="system-label">System</span>}</td>
                              <td>{u.host}</td>
                              <td>
                                {isActive
                                  ? (mysqlConnOk === true
                                    ? <span className="status-badge status-connected">{mysqlLiveAccessMode === 'ssh_root' ? 'Available via SSH' : 'Connected via SSH'}</span>
                                    : mysqlConnOk === false
                                      ? <span className="status-badge status-error">Verification failed</span>
                                      : <span className="status-badge status-connected">Configured</span>)
                                  : <span className="status-badge status-disconnected">Not connected</span>
                                }
                              </td>
                              <td className="actions-cell">
                                {canEdit && !isActive && !isProtected && (
                                  <button
                                    type="button"
                                    className="icon-action connect"
                                    onClick={() => openMysqlEditModal(u.user, u.host)}
                                    title="Connect to this user"
                                  >
                                    <Link2 size={13} />
                                  </button>
                                )}
                                {canEdit && !isProtected && (
                                <button
                                  type="button"
                                  className="icon-action"
                                  onClick={() => openMysqlEditModal(u.user, u.host)}
                                  title="Edit connection settings"
                                >
                                  <PenSquare size={13} />
                                </button>
                                )}
                                {canEdit && !isProtected && (
                                <button
                                  type="button"
                                  className="icon-action delete"
                                  onClick={() => setDeleteMysqlConfirm({ user: u.user, host: u.host })}
                                  disabled={deleteMysqlUserMutation.isPending}
                                  title="Delete this user"
                                >
                                  <Trash size={13} />
                                </button>
                                )}
                              </td>
                            </tr>
                          )
                        }) })()}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Card 5: Recording Retention */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Recording Retention</div>
              <label className="toggle-control">
                <input
                  type="checkbox"
                  checked={Boolean(form.retention_enabled)}
                  onChange={(e) => handleFieldChange('retention_enabled', e.target.checked)}
                />
                <span className="toggle-slider" />
                <span className="toggle-label">{form.retention_enabled ? 'Enabled' : 'Disabled'}</span>
              </label>
            </div>
            <div className="card-hint card-desc">
              Automatically deletes old recordings on your FreePBX server once per day via SSH.
              Timezone: {String((currentUser as any)?.timezone || 'UTC')}
            </div>
            <div className="field-grid field-grid-1">
              <div>
                <label className="field-label">Recordings Base Path</label>
                <input type="text" className="field-input" placeholder="/var/spool/asterisk/monitor" value={form.ssh_base_path} onChange={(e) => handleFieldChange('ssh_base_path', e.target.value)} />
              </div>
            </div>
            {(recordingsStats || isLoadingRecordingsStats || recordingsStatsError) && (
              <div className="card-footer">
                <span className="footer-label">Recordings:</span>{' '}
                {isLoadingRecordingsStats
                  ? 'Loading...'
                  : recordingsStatsError
                  ? <span className="text-error">Unavailable ({recordingsStatsError})</span>
                  : recordingsStats
                  ? (() => {
                      const first = formatDayDisplay(recordingsStats.firstDay)
                      const last = formatDayDisplay(recordingsStats.lastDay)
                      const days = computeInclusiveDays(recordingsStats.firstDay, recordingsStats.lastDay)
                      const daysText = typeof days === 'number' && Number.isFinite(days) && days > 0 ? ` (${days} ${days === 1 ? 'day' : 'days'})` : ''
                      const range = first && last ? ` | ${first} – ${last}${daysText}` : ''
                      return `${recordingsStats.fileCount.toLocaleString()} files | ${recordingsStats.sizeMB.toLocaleString()} MB${range}`
                    })()
                  : null}
              </div>
            )}
            <div className="field-grid field-grid-2">
              <div>
                <label className="field-label">Retention days</label>
                <input
                  type="number"
                  className="field-input"
                  min={1}
                  max={3650}
                  value={Number(form.retention_days || 30)}
                  onChange={(e) => handleFieldChange('retention_days', parseInt(e.target.value, 10) || 30)}
                  disabled={!form.retention_enabled}
                />
                <div className="field-hint">Delete recordings older than this many days.</div>
              </div>
              <div>
                <label className="field-label">Run time (daily)</label>
                <input
                  type="time"
                  className="field-input"
                  value={String(form.retention_run_time || '02:00')}
                  onChange={(e) => handleFieldChange('retention_run_time', e.target.value)}
                  disabled={!form.retention_enabled}
                />
                <div className="field-hint">Time (HH:MM) in the user&apos;s timezone.</div>
              </div>
            </div>
            {retentionMsg && (
              <div className={`inline-msg ${retentionMsg.type}`}>{retentionMsg.text}</div>
            )}
            <div className="card-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                <span className="footer-label">Schedule:</span>{' '}
                {(() => {
                  const last = formatUtcIsoInTz((accountSettings as any)?.freepbxSettings?.retention_last_run_at)
                  const next = formatUtcIsoInTz((accountSettings as any)?.freepbxSettings?.retention_next_run_at)
                  const lastResult = (accountSettings as any)?.freepbxSettings?.retention_last_result
                  const deletedCountRaw = lastResult?.candidateFiles
                  const deletedCount = deletedCountRaw === 0 || deletedCountRaw ? Number.parseInt(String(deletedCountRaw), 10) : null
                  const deletedSuffix = typeof deletedCount === 'number' && Number.isFinite(deletedCount) && deletedCount >= 0 ? ` (${deletedCount.toLocaleString()} deleted)` : ''
                  if (!last && !next) return 'No runs yet.'
                  if (last && next) return `Last: ${last}${deletedSuffix} | Next: ${next}`
                  if (last) return `Last: ${last}${deletedSuffix}`
                  return `Next: ${next}`
                })()}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={handleRunRetentionNow}
                  disabled={
                    !canEdit ||
                    !form.retention_enabled ||
                    !hasSshCreds ||
                    runRetentionNowMutation.isPending ||
                    retentionSaving
                  }
                  title={
                    !form.retention_enabled
                      ? 'Enable Recording Retention first'
                      : !hasSshCreds
                      ? 'SSH credentials are required'
                      : `Delete recordings older than ${Number(form.retention_days) || 30} days now`
                  }
                >
                  {runRetentionNowMutation.isPending ? 'Deleting...' : 'Delete now'}
                </button>
                <button type="button" className="primary-btn" onClick={handleSaveRetention} disabled={!canEdit || retentionSaving}>
                  {retentionSaving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>

          {/* Card 6: Sync History */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Sync History</div>
              <div className="card-actions">
                <button
                  type="button"
                  className="btn-outline"
                  onClick={handleManualSync}
                  disabled={syncMutation.isPending || !form.calls_sync_enabled || (!form.mysql_username && !accountSettings?.freepbxSettings?.mysql_username)}
                  title={!form.calls_sync_enabled ? 'Enable "Interactions sync with AI analysis" first' : ''}
                >
                  {syncMutation.isPending ? 'Syncing...' : 'Sync Now'}
                </button>
              </div>
            </div>
            {isCdrStatusLoading ? (
              <div className="card-hint">Loading sync history...</div>
            ) : cdrStatusData?.lastRuns && cdrStatusData.lastRuns.length > 0 ? (
              <div className="sync-list">
                {cdrStatusData.lastRuns.map((run: any, index: number) => (
                  <div key={index} className="sync-item">
                    <div className="sync-time">{new Date(run.at).toLocaleString()}</div>
                    <div className="sync-details">
                      {run.error ? (
                        <span className="text-error">Error: {run.error}</span>
                      ) : (
                        <span className="text-success">{run.synced} calls &middot; {run.reason}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="card-hint">No syncs recorded yet.</div>
            )}
          </div>

        </div>
      </div>

      <style jsx>{`
        /* ── Layout ── */
        .settings-container {
          width: 100%;
          padding: 20px 32px 40px;
        }
        .page-header {
          margin-bottom: 28px;
        }
        .page-title {
          font-size: 18px;
          font-weight: 600;
          color: #1a1a1a;
          margin-bottom: 4px;
        }
        .page-subtitle {
          color: #787774;
          font-size: 13px;
        }

        /* ── Toast (page-level) ── */
        .toast-message {
          padding: 10px 14px;
          border-radius: 6px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .toast-message.success { background: #e6f4ea; color: #1e7b34; border: 1px solid #b4dfc2; }
        .toast-message.error   { background: #fcebea; color: #b9382c; border: 1px solid #f5c6c3; }
        .toast-message.info    { background: #f0f0f0; color: #37352f; border: 1px solid #e1e0dd; }

        /* ── Card ── */
        .card {
          background: #ffffff;
          border: 1px solid #e5e4e2;
          border-radius: 8px;
          padding: 20px 24px;
          margin-bottom: 16px;
        }
        .card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 4px;
          flex-wrap: wrap;
        }
        .card-title {
          font-size: 14px;
          font-weight: 600;
          color: #1a1a1a;
        }
        .status-toggles {
          display: flex;
          flex-direction: column;
          gap: 10px;
          margin-bottom: 10px;
        }
        .status-toggle-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .toggle-state {
          font-size: 12px;
          color: #78756e;
        }
        .toggle-disabled {
          opacity: 0.45;
          pointer-events: none;
        }
        .direction-toggles {
          margin-top: 6px;
          padding: 12px 14px;
          border: 1px solid #ececea;
          border-radius: 8px;
          background: #fafaf7;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .direction-toggles-label {
          font-size: 12px;
          color: #78756e;
          margin-bottom: 2px;
        }
        .direction-toggle-row {
          padding: 2px 0;
        }
        .card-title-group {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
        }
        .card-actions {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }
        .card-hint {
          font-size: 12px;
          color: #787774;
          line-height: 1.5;
        }
        .card-desc {
          margin-bottom: 16px;
        }
        .card-detail {
          font-size: 13px;
          color: #37352f;
          margin-bottom: 8px;
        }
        .card-detail code {
          font-family: 'SF Mono', Monaco, Consolas, monospace;
          font-size: 12px;
          background: #f5f5f4;
          padding: 2px 6px;
          border-radius: 3px;
        }
        .card-footer {
          margin-top: 16px;
          padding-top: 12px;
          border-top: 1px solid #f0efed;
          font-size: 12px;
          color: #787774;
          line-height: 1.5;
        }
        .footer-label {
          font-weight: 600;
          color: #555;
        }

        /* ── Badges ── */
        .badge {
          display: inline-block;
          padding: 3px 9px;
          border-radius: 4px;
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0.2px;
          white-space: nowrap;
        }
        .badge-ok   { background: var(--app-accent-soft-bg); color: var(--app-accent-hover); border: 1px solid var(--app-accent-soft-border); }
        .badge-warn { background: #fff8e1; color: #8a6d00; border: 1px solid #f5e6a3; }
        .badge-none { background: #f5f5f4; color: #787774; border: 1px solid #e5e4e2; }
        .system-label { color: #a8a5a0; font-size: 0.75rem; margin-left: 8px; font-weight: 400; }

        /* ── Form fields ── */
        .field-grid {
          display: grid;
          gap: 14px;
          margin-bottom: 14px;
        }
        .field-grid-1 { grid-template-columns: 1fr; }
        .field-grid-2 { grid-template-columns: 1fr 1fr; }
        .field-grid-3 { grid-template-columns: 1fr 1fr 1fr; }
        .field-label {
          display: block;
          font-size: 11px;
          font-weight: 600;
          color: #555;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          margin-bottom: 5px;
        }
        .field-input,
        textarea.field-input {
          width: 100%;
          padding: 9px 12px;
          border: 1px solid #e1e0dd;
          border-radius: 7px;
          font-size: 13px;
          color: #1a1a1a;
          background: #fff;
          transition: border-color 0.15s;
        }
        .field-input:focus {
          outline: none;
          border-color: #a1a09c;
          box-shadow: 0 0 0 1px #d6d5d2;
        }
        .field-input:disabled {
          background: #fafaf9;
          color: #a0a0a0;
        }
        textarea.field-input {
          resize: none;
        }
        .field-hint {
          font-size: 11px;
          color: #999;
          margin-top: 4px;
          line-height: 1.4;
        }
        .password-row {
          display: flex;
          gap: 8px;
          align-items: center;
        }
        .password-row .field-input {
          flex: 1;
          min-width: 0;
        }

        /* ── Buttons ── */
        .btn-outline {
          padding: 8px 16px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 13px;
          color: #37352f;
          cursor: pointer;
          white-space: nowrap;
          transition: border-color 0.15s, background 0.15s;
        }
        .btn-outline:hover:not(:disabled) { background: #fafaf9; border-color: #c5c4c0; }
        .btn-outline:disabled { opacity: 0.55; cursor: not-allowed; }

        .btn-sm {
          padding: 6px 12px;
          border: 1px solid #d7d5d1;
          background: #fff;
          border-radius: 7px;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn-sm:disabled { opacity: 0.55; cursor: not-allowed; }

        .link-btn {
          margin-top: 5px;
          background: none;
          border: none;
          color: var(--app-accent);
          font-size: 11px;
          cursor: pointer;
          padding: 0;
        }

        /* ── Toggle ── */
        .toggle-control {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
          position: relative;
        }
        .toggle-control input {
          position: absolute;
          opacity: 0;
        }
        .toggle-slider {
          width: 38px;
          height: 22px;
          background: #dcdad7;
          border-radius: 999px;
          position: relative;
          transition: background 0.2s;
        }
        .toggle-slider::after {
          content: '';
          position: absolute;
          width: 16px;
          height: 16px;
          background: #fff;
          border-radius: 50%;
          top: 3px;
          left: 3px;
          transition: transform 0.2s;
        }
        .toggle-control input:checked + .toggle-slider { background: var(--app-accent); }
        .toggle-control input:checked + .toggle-slider::after { transform: translateX(16px); }
        .toggle-label {
          font-size: 13px;
          color: #37352f;
        }

        /* ── Collapse / Advanced ── */
        .collapse-toggle {
          margin-top: 10px;
          background: none;
          border: none;
          color: var(--app-accent);
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          padding: 0;
        }
        .collapse-toggle:hover { text-decoration: underline; }
        .advanced-section {
          margin-top: 12px;
          padding: 16px;
          border: 1px solid #eeedeb;
          border-radius: 6px;
          background: #fafaf9;
        }
        .existing-section {
          margin-top: 10px;
        }
        .mini-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 12px;
          margin-top: 6px;
        }
        .mini-table th {
          text-align: left;
          font-weight: 600;
          color: #555;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
          padding: 6px 10px;
          border-bottom: 1px solid #e5e4e2;
          background: #fafaf9;
        }
        .mini-table td {
          padding: 7px 10px;
          border-bottom: 1px solid #f0efed;
          color: #37352f;
          vertical-align: middle;
        }
        .mini-table code {
          font-family: 'SF Mono', Monaco, Consolas, monospace;
          font-size: 11px;
          background: #f5f5f4;
          padding: 1px 5px;
          border-radius: 3px;
        }
        .mini-table tr:last-child td {
          border-bottom: none;
        }
        .row-active {
          background: var(--app-accent-soft-bg);
        }
        .row-badge {
          margin-left: 8px;
          vertical-align: middle;
        }
        .checkbox-row {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 14px;
        }
        .checkbox-label {
          font-size: 13px;
          font-weight: 500;
          color: #37352f;
          display: flex;
          align-items: center;
          gap: 6px;
          cursor: pointer;
        }

        /* ── Inline messages ── */
        .inline-msg {
          margin-top: 8px;
          margin-bottom: 4px;
          padding: 8px 12px;
          border-radius: 5px;
          font-size: 12px;
          line-height: 1.5;
        }
        .inline-msg.success { background: var(--app-accent-soft-bg); color: var(--app-accent-hover); border: 1px solid var(--app-accent-soft-border); }
        .inline-msg.error   { background: #fcebea; color: #b9382c; border: 1px solid #f5c6c3; }

        .text-error   { color: #b9382c; }
        .text-success { color: var(--app-accent-hover); }

        /* ── Sync History ── */
        .sync-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .sync-item {
          padding: 10px 12px;
          background: #f9f9f8;
          border-radius: 6px;
          border-left: 3px solid #e5e4e2;
        }
        .sync-time {
          font-size: 12px;
          font-weight: 500;
          color: #37352f;
          margin-bottom: 3px;
        }
        .sync-details {
          font-size: 11px;
          color: #787774;
        }

        /* ── Save bar ── */
        /* ── Extensions-style apps table ── */
        .gql-apps-section {
          margin-top: 12px;
        }
        .table-wrap {
          background: #fff;
          border: 1px solid #e9e9e7;
          border-radius: 6px;
          overflow: auto;
        }
        .apps-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          font-family: inherit;
        }
        .apps-table th {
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
        .apps-table td {
          padding: 10px 14px;
          border-bottom: 1px solid #f1f1ef;
          color: #37352f;
          vertical-align: middle;
        }
        .apps-table tbody tr:hover {
          background: #fafaf9;
        }
        .apps-table tbody tr:last-child td {
          border-bottom: none;
        }
        .name-cell {
          font-weight: 600;
        }
        .client-id-code {
          font-family: 'SF Mono', Monaco, Consolas, monospace;
          font-size: 11px;
          background: #f5f5f4;
          padding: 2px 6px;
          border-radius: 3px;
        }
        .scopes-cell {
          font-size: 11px;
          color: #787774;
          max-width: 260px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .actions-th {
          text-align: right;
        }
        .actions-cell {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 6px;
          white-space: nowrap;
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
        .icon-action.delete:hover:not(:disabled) {
          background: #fce8e6;
          color: #c0362c;
        }
        .icon-action.connect:hover:not(:disabled) {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
        }
        .icon-action:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
        .bulk-check {
          padding: 4px;
          color: #787774;
        }
        .bulk-check:hover {
          color: var(--app-accent);
        }
        .bulk-check.bulk-check-selected {
          color: var(--app-accent);
        }
        .check-row {
          display: flex;
          align-items: center;
          gap: 4px;
          cursor: pointer;
          font-size: 13px;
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
        .modal-body {
          font-size: 14px;
          color: #37352f;
          line-height: 1.6;
          margin: 0 0 4px 0;
        }
        .modal-danger-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 7px 16px;
          font-size: 13px;
          font-weight: 500;
          border: none;
          border-radius: 7px;
          background: #c0362c;
          color: #fff;
          cursor: pointer;
          font-family: inherit;
          white-space: nowrap;
        }
        .modal-danger-btn:hover {
          background: #a52e25;
        }
        .modal-danger-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        /* ── Status badges (extensions-style) ── */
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
        .status-connected {
          background-color: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }
        .status-disconnected {
          background-color: rgba(55, 53, 47, 0.09);
          color: #37352f;
        }
        .status-error {
          background-color: #fef2f2;
          color: #dc2626;
        }
        .status-ss {
          background-color: #faf5ff;
          color: #7c3aed;
        }
        .status-le {
          background-color: #f0fdf4;
          color: #16a34a;
        }

        /* ── Port badges ── */
        .port-badges {
          display: flex;
          gap: 6px;
          align-items: center;
          margin-right: 8px;
        }
        .port-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 999px;
          font-size: 11px;
          font-weight: 600;
          background: rgba(55, 53, 47, 0.08);
          color: #555;
        }
        .port-badge-secure {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent-hover);
        }

        /* ── Modal (extensions-style) ── */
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
          width: 520px;
          max-width: 92vw;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
          font-family: inherit;
        }
        .modal-wide { width: 580px; }
        .modal-field-row {
          display: flex;
          gap: 16px;
        }
        .modal-title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px 0;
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
          border-radius: 7px;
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
        .scopes-textarea {
          resize: vertical;
          min-height: 60px;
          line-height: 1.5;
        }
        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 24px;
        }
        .primary-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 7px 16px;
          font-size: 13px;
          font-weight: 500;
          border: none;
          border-radius: 7px;
          background: var(--app-accent);
          color: #fff;
          cursor: pointer;
          font-family: inherit;
          white-space: nowrap;
        }
        .primary-btn:hover {
          background: var(--app-accent-hover);
        }
        .primary-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .primary-btn.btn-muted {
          opacity: 0.45;
          cursor: not-allowed;
          pointer-events: none;
        }
        .ghost-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 7px 16px;
          font-size: 13px;
          font-weight: 500;
          border: 1px solid #e5e4e2;
          border-radius: 7px;
          background: #fff;
          color: #37352f;
          cursor: pointer;
          font-family: inherit;
          white-space: nowrap;
        }
        .ghost-btn:hover {
          background: #f5f5f4;
        }

        /* ── Responsive ── */
        @media (max-width: 700px) {
          .settings-container { padding: 16px; }
          .card { padding: 16px; }
          .card-header { flex-direction: column; align-items: flex-start; }
          .field-grid-2, .field-grid-3 { grid-template-columns: 1fr; }
        }
      `}</style>
    </DashboardLayout>
  )
}
