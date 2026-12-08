'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  ArrowLeft,
  Home,
  Users,
  Phone,
  Smartphone,
  Hash,
  PhoneIncoming,
  GitBranch,
  UsersRound,
  PhoneOutgoing,
  Layers,
  Network,
  Mic,
  Megaphone,
  Music,
  AlarmClock,
  Settings,
  CreditCard,
  Server,
} from 'lucide-react'
import styles from './Sidebar.module.css'
import { NavLinks, NavSection, SidebarFrame, UserCard, type NavEntry } from './SidebarFrame'
import { useUser } from '@/hooks/use-user'
import { useAdminAccount } from '@/hooks/use-admin-accounts'
import { useAsteriskTenant } from '@/hooks/use-asterisk-tenant'
import { isAdmin, isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'

export default function TenantSidebar({ accountId }: { accountId: string }) {
  const pathname = usePathname()
  const { data: currentUser } = useUser()
  const { data: myPermissions } = useMyPermissions({ enabled: !!currentUser })
  const { data: account } = useAdminAccount(accountId, { enabled: isAdmin(currentUser) })
  const { data: tenantCtx } = useAsteriskTenant()
  const superAdmin = isSuperAdmin(currentUser)
  const can = (permKey: string) => superAdmin || hasPermission(myPermissions, permKey)

  const base = `/console/accounts/${accountId}`
  const entry = (path: string, label: string, icon: NavEntry['icon'], permKey: string): NavEntry[] =>
    can(permKey) ? [{ href: `${base}/${path}`, label, icon }] : []

  const tenant = tenantCtx?.tenant ?? null

  return (
    <SidebarFrame footer={<UserCard title={account?.name || 'Account'} name="Managed from the console" email={account?.billingEmail || ''} />}>
      <Link href="/console/accounts" className={styles.backLink}>
        <ArrowLeft size={15} />
        All accounts
      </Link>
      <div className={styles.tenantHeader}>
        <div className={styles.tenantName}>{account?.name || 'Loading account...'}</div>
        <div className={styles.tenantMeta}>
          {tenant ? `${tenant.tenantCode} · ${tenant.server?.name || 'server'}` : 'No tenant'}
        </div>
      </div>

      <NavLinks entries={[{ href: base, label: 'Home', icon: Home, exact: true }]} pathname={pathname} />
      <NavSection
        title="People & Devices"
        pathname={pathname}
        entries={[
          ...entry('users', 'Users', Users, 'users.view'),
          ...entry('extensions', 'Extensions', Phone, 'extensions.view'),
          ...entry('devices', 'Devices', Smartphone, 'devices.view'),
        ]}
      />
      <NavSection
        title="Call Routing"
        pathname={pathname}
        entries={[
          ...entry('numbers', 'Numbers', Hash, 'numbers.view'),
          ...entry('inbound-routes', 'Inbound Routes', PhoneIncoming, 'inbound_routes.view'),
          ...entry('ivr', 'IVR', GitBranch, 'ivr.view'),
          ...entry('ring-groups', 'Ring Groups', UsersRound, 'ring_groups.view'),
          ...entry('outbound-routes', 'Outbound Routes', PhoneOutgoing, 'outbound_routes.view'),
          ...entry('class-of-service', 'Class of Service', Layers, 'class_of_service.view'),
          ...entry('trunks', 'Trunks', Network, 'trunks.view'),
        ]}
      />
      <NavSection
        title="Media"
        pathname={pathname}
        entries={[
          ...entry('recordings', 'System Recordings', Mic, 'system_recordings.view'),
          ...entry('announcements', 'Announcements', Megaphone, 'announcements.view'),
          ...entry('music-on-hold', 'Music on Hold', Music, 'music_on_hold.view'),
          ...entry('wakeup-calls', 'Wakeup Calls', AlarmClock, 'wakeup_calls.view'),
        ]}
      />
      <NavSection
        title="Account"
        pathname={pathname}
        entries={[
          ...entry('settings', 'Account Settings', Settings, 'accounts.view'),
          ...entry('billing', 'Billing', CreditCard, 'billing.view'),
          ...entry('tenant', 'Tenant', Server, 'asterisk_integration.view'),
        ]}
      />
    </SidebarFrame>
  )
}
