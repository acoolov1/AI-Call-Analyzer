'use client'

import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Building2, Users, Shield, Lock, Server, ServerCog, Mail, Phone, Smartphone, Brain } from 'lucide-react'
import { NavLinks, SidebarFrame, UserCard, type NavEntry } from './SidebarFrame'
import { useUser } from '@/hooks/use-user'
import { isAdmin, isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'

export default function ConsoleSidebar() {
  const pathname = usePathname()
  const { data: session } = useSession()
  const { data: currentUser } = useUser()
  const { data: myPermissions } = useMyPermissions({ enabled: !!currentUser })
  const superAdmin = isSuperAdmin(currentUser)
  const can = (permKey: string) => superAdmin || hasPermission(myPermissions, permKey)

  const entries: NavEntry[] = [
    ...(can('accounts.view') ? [{ href: '/console/accounts', label: 'Accounts', icon: Building2 }] : []),
    ...(can('accounts.view') ? [{ href: '/console/users', label: 'Users', icon: Users }] : []),
    ...(superAdmin ? [{ href: '/console/admins', label: 'Admins', icon: Shield }] : []),
    ...(can('permissions.view') || can('permissions.edit') ? [{ href: '/console/permissions', label: 'Permissions', icon: Lock }] : []),
    ...(can('asterisk_servers.manage') ? [{ href: '/console/servers', label: 'Asterisk Servers', icon: Server }] : []),
    ...(can('system_monitor.view') ? [{ href: '/console/system', label: 'System Monitor', icon: ServerCog }] : []),
    ...(isAdmin(currentUser) || can('email_integration.view') || can('email_integration.edit') ? [{ href: '/console/email', label: 'Email Integration', icon: Mail }] : []),
    ...(can('yealink_provision.view') ? [{ href: '/console/yealink', label: 'Yealink Provision', icon: Phone }] : []),
    ...(can('webphone_settings.view') ? [{ href: '/console/webphone', label: 'Webphone', icon: Smartphone }] : []),
    ...(can('openai_integration.view') ? [{ href: '/console/openai', label: 'OpenAI Integration', icon: Brain }] : []),
  ]

  const name = [currentUser?.firstName, currentUser?.lastName].filter(Boolean).join(' ').trim()
  const email = session?.user?.email || currentUser?.email || ''

  return (
    <SidebarFrame footer={<UserCard title="WiseCall Console" name={name || (superAdmin ? 'Super Admin' : 'Admin')} email={email} />}>
      <NavLinks entries={entries} pathname={pathname} />
    </SidebarFrame>
  )
}
