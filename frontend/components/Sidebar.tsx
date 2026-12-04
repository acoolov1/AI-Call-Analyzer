'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession, signOut } from 'next-auth/react'
import {
  Home,
  Settings,
  LogOut,
  ChevronDown,
  User,
  Sliders,
  PhoneCall,
  ServerCog,
  Brain,
  Shield,
  Users,
  Search,
  CreditCard,
  Inbox,
  Phone,
  Smartphone,
  Network,
  PhoneIncoming,
  PhoneOutgoing,
  Mic,
  Megaphone,
  Music,
  GitBranch,
  AlarmClock,
  Server,
  Hash,
  Lock,
  Mail,
  Building2,
  Layers,
} from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import styles from './Sidebar.module.css'
import { useUser } from '@/hooks/use-user'
import { useAdminUser } from '@/contexts/AdminUserContext'
import { useCompanyContext } from '@/contexts/CompanyContext'
import { useAllUsers } from '@/hooks/use-admin'
import { useAdminAccounts } from '@/hooks/use-admin-accounts'
import { canUseApp, isAdmin, isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useMyWebphone } from '@/hooks/use-my-webphone'
import { useMyAsteriskWebphone } from '@/hooks/use-asterisk-extensions'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'
import apiClient from '@/lib/api-client'

export default function Sidebar() {
  const pathname = usePathname()
  const { data: session } = useSession()
  const { data: currentUser } = useUser()
  const { selectedUserId, selectedAccountId, selectedUserEmail, isViewingAsAdmin, selectUser, selectAccount, clearSelection } = useAdminUser()
  const { selectedCompanyAccountId, selectCompanyAccount, clearCompanyAccount } = useCompanyContext()
  const { data: allUsers = [] } = useAllUsers({ enabled: isSuperAdmin(currentUser) })
  const { data: allAccounts = [] } = useAdminAccounts('', { enabled: isSuperAdmin(currentUser) })
  const { data: myPermissions } = useMyPermissions({ enabled: !!currentUser })
  // The top-left webphone launcher is platform-aware: FreePBX accounts resolve the user's
  // own extension via the FreePBX /me endpoint; native-Asterisk accounts resolve it via the
  // Asterisk /me endpoint (assigned_user_id). Only one query runs per account platform.
  const { data: resolvedPlatform } = useResolvedPbxPlatform()
  const isAsteriskAccount = resolvedPlatform === 'asterisk'
  const { data: freepbxWebphone } = useMyWebphone({ enabled: canUseApp(currentUser) && !isAsteriskAccount })
  const { data: asteriskWebphone } = useMyAsteriskWebphone({ enabled: canUseApp(currentUser) && isAsteriskAccount })
  const myWebphone = isAsteriskAccount ? asteriskWebphone : freepbxWebphone

  const openWebphone = () => {
    // Reuse the webphone window by NAME so a reopen never spawns a duplicate and — crucially —
    // never reloads an already-open dialer (which would drop an in-progress call). We must NOT
    // pass `noopener` here: it would place the popup in a separate browsing-context group,
    // making it untargetable by name after the app itself reloads. Passing an empty URL reuses
    // the named window without navigating it; a window we just created reads as `about:blank`,
    // which is the only case where we actually load the dialer.
    // Asterisk accounts load the shared dialer in "me" mode (src=asterisk, owner-resolved);
    // admin impersonation scope is forwarded so it resolves the right tenant.
    let target = '/webphone'
    if (isAsteriskAccount) {
      const p = new URLSearchParams({ src: 'asterisk' })
      if (selectedUserId) p.set('userId', selectedUserId)
      if (selectedAccountId) p.set('accountId', selectedAccountId)
      target = `/webphone?${p.toString()}`
    }
    const win = window.open('', 'wisecall-webphone', 'width=380,height=600')
    if (!win) return // popup blocked
    try {
      if (win.location.href === 'about:blank') win.location.href = target
    } catch {
      // Cross-origin read guard (defensive; the dialer is same-origin): fall back to loading it.
      win.location.href = target
    }
    win.focus()
  }

  const can = (permKey: string) => {
    if (isSuperAdmin(currentUser)) return true
    return hasPermission(myPermissions, permKey)
  }

  const [settingsExpanded, setSettingsExpanded] = useState(pathname?.startsWith('/settings'))
  const [userDropdownOpen, setUserDropdownOpen] = useState(false)
  const [userSearchQuery, setUserSearchQuery] = useState('')
  const [isSwitchingCompany, setIsSwitchingCompany] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setUserDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!currentUser) return
    if (!isSuperAdmin(currentUser) && isViewingAsAdmin) {
      clearSelection()
    }
  }, [currentUser, isViewingAsAdmin, clearSelection])

  useEffect(() => {
    if (!currentUser || isSuperAdmin(currentUser)) return
    const accessibleAccounts = currentUser.accessibleAccounts || []
    if (accessibleAccounts.length <= 1) {
      clearCompanyAccount()
      return
    }
    if (selectedCompanyAccountId && accessibleAccounts.some((account) => account.accountId === selectedCompanyAccountId)) {
      return
    }
    const defaultAccountId = currentUser.defaultAccountId || currentUser.accountId || null
    if (defaultAccountId) {
      selectCompanyAccount(defaultAccountId)
    }
  }, [currentUser, selectedCompanyAccountId, selectCompanyAccount, clearCompanyAccount])

  const isActive = (path: string) => {
    if (path === '/home') {
      return pathname === '/home'
    }
    if (path === '/pbx-call-history') {
      return pathname === '/pbx-call-history'
    }
    if (path === '/interactions') {
      return pathname === '/interactions' || pathname?.startsWith('/interactions/')
    }
    if (path === '/extensions') {
      return pathname === '/extensions'
    }
    if (path === '/devices') {
      return pathname === '/devices'
    }
    if (path === '/numbers') {
      return pathname === '/numbers'
    }
    if (path === '/trunks') {
      return pathname === '/trunks'
    }
    if (path === '/inbound-routes') {
      return pathname === '/inbound-routes'
    }
    if (path === '/outbound-routes') {
      return pathname === '/outbound-routes'
    }
    if (path === '/recordings') {
      return pathname === '/recordings'
    }
    if (path === '/announcements') {
      return pathname === '/announcements'
    }
    if (path === '/music-on-hold') {
      return pathname === '/music-on-hold'
    }
    if (path === '/ring-groups') {
      return pathname === '/ring-groups'
    }
    if (path === '/ivr') {
      return pathname === '/ivr'
    }
    if (path === '/wakeup-calls') {
      return pathname === '/wakeup-calls'
    }
    if (path === '/pbx-system') {
      return pathname === '/pbx-system'
    }
    if (path === '/pbx-firewall') {
      return pathname === '/pbx-firewall'
    }
    if (path === '/bulk-freepbx') {
      return pathname === '/bulk-freepbx'
    }
    if (path === '/voicemail') {
      return pathname === '/voicemail'
    }
    if (path === '/billing') {
      return pathname === '/billing' || pathname?.startsWith('/billing/')
    }
    if (path === '/admin/permissions') {
      return pathname === '/admin/permissions'
    }
    if (path === '/admin/users') {
      return pathname === '/admin/users' || pathname?.startsWith('/admin/users/')
    }
    if (path === '/admin') {
      return pathname === '/admin' || (pathname?.startsWith('/admin/') && pathname !== '/admin/permissions' && !pathname?.startsWith('/admin/users/'))
    }
    if (path.startsWith('/settings')) {
      return pathname === path
    }
    return false
  }

  const baseMenuItems = canUseApp(currentUser)
    ? [
        { href: '/home', label: 'Home', icon: Home },
        ...(can('call_history.view') ? [{ href: '/pbx-call-history', label: 'Call History', icon: PhoneCall }] : []),
        ...(can('interactions.view') ? [{ href: '/interactions', label: 'Interactions', icon: Brain }] : []),
        ...(can('voicemail.view') ? [{ href: '/voicemail', label: 'Voicemail', icon: Inbox }] : []),
        ...(can('users.view') ? [{ href: '/users', label: 'Users', icon: Users }] : []),
        ...(can('extensions.view') ? [{ href: '/extensions', label: 'Extensions', icon: Phone }] : []),
        ...(can('devices.view') ? [{ href: '/devices', label: 'Devices', icon: Smartphone }] : []),
        ...(can('numbers.view') ? [{ href: '/numbers', label: 'Numbers', icon: Hash }] : []),
        ...(can('trunks.view') ? [{ href: '/trunks', label: 'Trunks', icon: Network }] : []),
        ...(can('inbound_routes.view') ? [{ href: '/inbound-routes', label: 'Inbound Routes', icon: PhoneIncoming }] : []),
        ...(can('outbound_routes.view') ? [{ href: '/outbound-routes', label: 'Outbound Routes', icon: PhoneOutgoing }] : []),
        ...(isAsteriskAccount && can('class_of_service.view') ? [{ href: '/class-of-service', label: 'Class of Service', icon: Layers }] : []),
        ...(can('system_recordings.view') ? [{ href: '/recordings', label: 'System Recordings', icon: Mic }] : []),
        ...(can('announcements.view') ? [{ href: '/announcements', label: 'Announcements', icon: Megaphone }] : []),
        ...(can('music_on_hold.view') ? [{ href: '/music-on-hold', label: 'Music on Hold', icon: Music }] : []),
        ...(can('ring_groups.view') ? [{ href: '/ring-groups', label: 'Ring Groups', icon: Users }] : []),
        ...(can('ivr.view') ? [{ href: '/ivr', label: 'IVR', icon: GitBranch }] : []),
        ...(can('wakeup_calls.view') ? [{ href: '/wakeup-calls', label: 'Wakeup Calls', icon: AlarmClock }] : []),
        ...(can('pbx_system.view') ? [{ href: '/pbx-system', label: 'PBX System', icon: Server }] : []),
        ...(can('pbx_firewall.view') ? [{ href: '/pbx-firewall', label: 'PBX Firewall', icon: Shield }] : []),
        ...(can('bulk_freepbx.view') ? [{ href: '/bulk-freepbx', label: 'Bulk FreePBX', icon: ServerCog }] : []),
      ]
    : []

  const menuItems = baseMenuItems

  const allSettingsItems = [
    { href: '/admin', label: 'Accounts', icon: Building2, visible: () => can('accounts.view') },
    { href: '/admin/users', label: 'Users', icon: Users, visible: () => isSuperAdmin(currentUser) },
    { href: '/admin/permissions', label: 'Permissions', icon: Lock, visible: () => can('permissions.view') || can('permissions.edit') },
    { href: '/settings/account', label: 'Account Settings', icon: User, visible: () => can('account_settings.view') },
    { href: '/billing', label: 'Billing', icon: CreditCard, visible: () => can('billing.view') },
    { href: '/settings/preferences', label: 'Preferences', icon: Sliders, visible: () => can('preferences.view') },
    { href: '/settings/twilio', label: 'Twilio Call Settings', icon: PhoneCall, visible: () => can('twilio_settings.view') },
    { href: '/settings/freepbx', label: 'FreePBX Integration', icon: ServerCog, visible: () => can('freepbx_integration.view') },
    { href: '/settings/asterisk', label: 'Asterisk Integration', icon: Server, visible: () => can('asterisk_integration.view') },
    { href: '/settings/openai', label: 'OpenAI Integration', icon: Brain, visible: () => can('openai_integration.view') },
    { href: '/settings/email', label: 'Email Integration', icon: Mail, visible: () => isAdmin(currentUser) || can('email_integration.view') || can('email_integration.edit') },
    { href: '/settings/yealink-provision', label: 'Yealink Provision', icon: Phone, visible: () => can('yealink_provision.view') },
    { href: '/settings/webphone', label: 'Webphone', icon: Smartphone, visible: () => can('webphone_settings.view') },
    { href: '/settings/system', label: 'System Monitor', icon: ServerCog, visible: () => can('system_monitor.view') },
  ]

  const settingsSubItems = allSettingsItems.filter((item) => item.visible())

  const displayEmail = isViewingAsAdmin ? selectedUserEmail : (session?.user?.email || 'User')
  const getNameCompanyLabel = (firstName?: string, lastName?: string, companyName?: string) => {
    const name = [firstName, lastName].filter(Boolean).join(' ').trim()
    const company = (companyName || '').trim()
    if (name && company) return `${name} (${company})`
    if (name) return name
    if (company) return company
    return ''
  }

  const selectedUserProfile = isViewingAsAdmin
    ? allUsers.find((u) => u.id === selectedUserId)
    : undefined

  const selectedAccount = isViewingAsAdmin
    ? allAccounts.find((account) => account.id === selectedAccountId)
      || allAccounts.find((account) => account.id === selectedUserProfile?.accountId)
      || allAccounts.find((account) => account.owner?.id === selectedUserId)
    : undefined

  const accessibleAccounts = currentUser?.accessibleAccounts || []
  const multiCompanyAccounts = accessibleAccounts.filter((account) => account.accountId)
  const selectedCompanyMembership = multiCompanyAccounts.find((account) => account.accountId === selectedCompanyAccountId)
    || currentUser?.defaultMembership
    || multiCompanyAccounts.find((account) => account.accountId === currentUser?.accountId)
    || null
  const isMultiCompanyUser = !isSuperAdmin(currentUser) && multiCompanyAccounts.length > 1

  const filteredAccounts = allAccounts.filter((account) => {
    const query = userSearchQuery.trim().toLowerCase()
    if (!query) return true

    const ownerName = [account.owner?.firstName, account.owner?.lastName].filter(Boolean).join(' ').trim()
    const values = [
      account.name,
      account.slug,
      account.billingEmail,
      account.phone,
      account.owner?.email,
      ownerName,
    ]

    return values.some((value) => (value || '').toLowerCase().includes(query))
  })

  const getAccountSubtitle = (account: (typeof allAccounts)[number]) => {
    if (!account.owner) return 'No owner available for impersonation'

    const ownerName = [account.owner.firstName, account.owner.lastName].filter(Boolean).join(' ').trim()
    if (ownerName) {
      return account.owner.email ? `${ownerName} · ${account.owner.email}` : ownerName
    }

    return account.owner.email
  }

  const displayNameLine = isViewingAsAdmin
    ? selectedAccount?.name
      || getNameCompanyLabel(selectedUserProfile?.firstName, selectedUserProfile?.lastName, selectedUserProfile?.companyName)
      || displayEmail
    : (selectedCompanyMembership?.accountName || getNameCompanyLabel(currentUser?.firstName, currentUser?.lastName, currentUser?.companyName) || displayEmail)

  const displaySubLine = isViewingAsAdmin
    ? selectedUserEmail || selectedAccount?.owner?.email || 'Selected account'
    : (isMultiCompanyUser ? `${displayEmail}` : displayEmail)

  const selectedFooterAccountLine = isViewingAsAdmin
    ? (selectedAccount?.name || selectedUserProfile?.companyName || 'Selected account')
    : (selectedCompanyMembership?.accountName || currentUser?.companyName || 'Your account')

  const selectedAdminOwnerName = [selectedAccount?.owner?.firstName, selectedAccount?.owner?.lastName].filter(Boolean).join(' ').trim()
  const selectedFooterUserLine = isViewingAsAdmin
    ? (
      [selectedUserProfile?.firstName, selectedUserProfile?.lastName].filter(Boolean).join(' ').trim()
      || selectedAdminOwnerName
      || 'No owner available'
    )
    : (
      [currentUser?.firstName, currentUser?.lastName].filter(Boolean).join(' ').trim()
      || 'User'
    )

  const selectedFooterEmailLine = isViewingAsAdmin
    ? (selectedUserEmail || selectedAccount?.owner?.email || 'No email available')
    : displayEmail

  const handleUserClick = () => {
    if (isSuperAdmin(currentUser) || isMultiCompanyUser) {
      setUserDropdownOpen(!userDropdownOpen)
    }
  }

  const handleSelectAccount = (accountId: string) => {
    const account = allAccounts.find((entry) => entry.id === accountId)
    if (!account) return

    selectAccount(account.id, account.name)
    setUserDropdownOpen(false)
    setUserSearchQuery('')
  }

  const handleBackToYourAccount = () => {
    clearSelection()
    setUserDropdownOpen(false)
    setUserSearchQuery('')
  }

  const handleSelectCompany = async (accountId: string) => {
    try {
      setIsSwitchingCompany(true)
      await apiClient.post('/api/v1/user/switch-account', { accountId })
      selectCompanyAccount(accountId)
      setUserDropdownOpen(false)
      setUserSearchQuery('')
      window.location.href = '/home'
    } finally {
      setIsSwitchingCompany(false)
    }
  }

  const avatarLabel = isViewingAsAdmin
    ? (selectedAccount?.name || selectedUserEmail || 'U')
    : (displayEmail || 'U')

  return (
    <div className={styles.sidebar}>
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarLogo}>
          <img src="/wisecalllogo7.PNG" alt="WiseCall" className={styles.sidebarLogoImg} />
        </div>
      </div>

      <nav className={styles.sidebarNav}>
        {myWebphone?.enabled && (
          <button
            type="button"
            className={styles.navItem}
            onClick={openWebphone}
            title={myWebphone.deskExtension ? `Launch webphone (ext ${myWebphone.deskExtension})` : 'Launch webphone'}
          >
            <Smartphone className={styles.navIcon} size={18} strokeWidth={1.8} />
            <span className={styles.navLabel}>Webphone</span>
          </button>
        )}
        {menuItems.map((item) => {
          const active = isActive(item.href)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`${styles.navItem} ${active ? styles.active : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon className={styles.navIcon} size={18} strokeWidth={1.8} />
              <span className={styles.navLabel}>{item.label}</span>
            </Link>
          )
        })}

        {/* Settings with Submenu */}
        <div className={styles.navItemWithSubmenu}>
          <button
            className={`${styles.navItem} ${pathname?.startsWith('/settings') ? styles.active : ''}`}
            onClick={() => setSettingsExpanded(!settingsExpanded)}
            type="button"
          >
            <Settings className={styles.navIcon} size={18} strokeWidth={1.8} />
            <span className={styles.navLabel}>Settings</span>
            <ChevronDown 
              className={`${styles.chevronIcon} ${settingsExpanded ? styles.chevronExpanded : ''}`} 
              size={16} 
              strokeWidth={2}
            />
          </button>
          
          <div className={`${styles.submenu} ${settingsExpanded ? styles.submenuExpanded : ''}`}>
            {settingsSubItems.map((item) => {
              const active = isActive(item.href)
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`${styles.submenuItem} ${active ? styles.active : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon className={styles.navIcon} size={16} strokeWidth={1.8} />
                  <span className={styles.navLabel}>{item.label}</span>
                </Link>
              )
            })}
          </div>
        </div>
      </nav>

      <div className={styles.sidebarFooter}>
        <div className={styles.userSelectorWrapper} ref={dropdownRef}>
          <div 
            className={`${styles.userInfo} ${(isSuperAdmin(currentUser) || isMultiCompanyUser) ? styles.userInfoClickable : ''} ${isViewingAsAdmin ? styles.userInfoAdmin : ''}`}
            onClick={handleUserClick}
            role={(isSuperAdmin(currentUser) || isMultiCompanyUser) ? 'button' : undefined}
            tabIndex={(isSuperAdmin(currentUser) || isMultiCompanyUser) ? 0 : undefined}
          >
            <div className={styles.userAvatar}>
              {isViewingAsAdmin && <Shield size={14} className={styles.adminBadge} />}
              {avatarLabel.charAt(0).toUpperCase() || 'U'}
            </div>
            <div className={styles.userDetails}>
              <div className={styles.userAccountLine}>{selectedFooterAccountLine}</div>
              <div className={styles.userNameLine}>{selectedFooterUserLine}</div>
              <div className={styles.userEmailLine}>{selectedFooterEmailLine}</div>
            </div>
            {(isSuperAdmin(currentUser) || isMultiCompanyUser) && (
              <ChevronDown 
                className={`${styles.userChevron} ${userDropdownOpen ? styles.chevronExpanded : ''}`} 
                size={16} 
              />
            )}
          </div>

          {/* Account Dropdown for Super Admins */}
          {userDropdownOpen && (isSuperAdmin(currentUser) || isMultiCompanyUser) && (
            <div className={styles.userDropdown}>
              {isSuperAdmin(currentUser) && isViewingAsAdmin && (
                <>
                  <button
                    className={styles.userDropdownItem}
                    onClick={handleBackToYourAccount}
                  >
                    <Shield size={14} />
                    <span>Back to Your Account</span>
                  </button>
                  <div className={styles.userDropdownDivider} />
                </>
              )}

              {/* Search */}
              <div className={styles.userDropdownSearch}>
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Search accounts..."
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>

              {/* Account list */}
              <div className={styles.userDropdownList}>
                {isSuperAdmin(currentUser) ? (
                  filteredAccounts.length === 0 ? (
                    <div className={styles.userDropdownEmpty}>No accounts found</div>
                  ) : (
                    filteredAccounts.map((account) => (
                        <button
                          key={account.id}
                          className={`${styles.userDropdownItem} ${selectedAccount?.id === account.id ? styles.selected : ''}`}
                          onClick={() => handleSelectAccount(account.id)}
                        >
                          <div className={styles.userDropdownAvatar}>
                            {account.name.charAt(0).toUpperCase()}
                          </div>
                          <div className={styles.userDropdownDetails}>
                            <div className={styles.userDropdownEmail}>
                              {account.name}
                            </div>
                            <div className={styles.userDropdownPlan}>
                              {getAccountSubtitle(account)}
                            </div>
                          </div>
                        </button>
                      ))
                  )
                ) : (
                  multiCompanyAccounts
                    .filter((account) => {
                      const query = userSearchQuery.trim().toLowerCase()
                      if (!query) return true
                      return account.accountName.toLowerCase().includes(query)
                    }).length === 0 ? (
                      <div className={styles.userDropdownEmpty}>No accounts found</div>
                    ) : (
                      multiCompanyAccounts
                        .filter((account) => {
                          const query = userSearchQuery.trim().toLowerCase()
                          if (!query) return true
                          return account.accountName.toLowerCase().includes(query)
                        })
                        .map((account) => (
                          <button
                            key={account.accountId}
                            className={`${styles.userDropdownItem} ${selectedCompanyMembership?.accountId === account.accountId ? styles.selected : ''}`}
                            disabled={isSwitchingCompany}
                            onClick={() => handleSelectCompany(account.accountId)}
                          >
                            <div className={styles.userDropdownAvatar}>
                              {account.accountName.charAt(0).toUpperCase()}
                            </div>
                            <div className={styles.userDropdownDetails}>
                              <div className={styles.userDropdownEmail}>
                                {account.accountName}
                              </div>
                              <div className={styles.userDropdownPlan}>
                                {account.role}{account.isDefault ? ' · Default' : ''}
                              </div>
                            </div>
                          </button>
                        ))
                    )
                )}
              </div>
            </div>
          )}
        </div>

        <button
          className={styles.logoutBtn}
          onClick={() => { clearSelection(); clearCompanyAccount(); signOut({ callbackUrl: '/login' }); }}
          title="Sign out"
          type="button"
        >
          <LogOut className={styles.navIcon} size={18} strokeWidth={1.8} />
          <span className={styles.navLabel}>Sign out</span>
        </button>
      </div>
    </div>
  )
}
