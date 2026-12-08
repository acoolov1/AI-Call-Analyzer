'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useEffect, useRef, useState } from 'react'
import { Home, PhoneCall, Brain, Inbox, User, Smartphone, LayoutDashboard, ChevronDown, Search } from 'lucide-react'
import styles from './Sidebar.module.css'
import { NavLinks, SidebarFrame, UserCard, type NavEntry } from './SidebarFrame'
import { useUser } from '@/hooks/use-user'
import { useCompanyContext } from '@/contexts/CompanyContext'
import { canUseApp, isAdmin, isSuperAdmin } from '@/lib/permissions'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { useMyAsteriskWebphone } from '@/hooks/use-asterisk-extensions'
import apiClient from '@/lib/api-client'
import { hardNavigate } from '@/lib/navigation'

export default function AppSidebar() {
  const pathname = usePathname()
  const { data: session } = useSession()
  const { data: currentUser } = useUser()
  const { data: myPermissions } = useMyPermissions({ enabled: !!currentUser })
  const { selectedCompanyAccountId, selectCompanyAccount, clearCompanyAccount } = useCompanyContext()
  const { data: myWebphone } = useMyAsteriskWebphone({ enabled: canUseApp(currentUser) })
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [isSwitchingCompany, setIsSwitchingCompany] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const platformAdmin = isAdmin(currentUser)
  const can = (permKey: string) => isSuperAdmin(currentUser) || hasPermission(myPermissions, permKey)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!currentUser || platformAdmin) return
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
  }, [currentUser, platformAdmin, selectedCompanyAccountId, selectCompanyAccount, clearCompanyAccount])

  const openWebphone = () => {
    // Reuse the webphone window by NAME so a reopen never spawns a duplicate and never reloads an
    // already-open dialer (which would drop an in-progress call). No `noopener`: it would place the
    // popup in a separate browsing-context group, making it untargetable by name after the app
    // reloads. An empty URL reuses the named window without navigating it; a freshly created window
    // reads as `about:blank`, the only case where we actually load the dialer.
    const target = '/webphone?src=asterisk'
    const win = window.open('', 'wisecall-webphone', 'width=380,height=600')
    if (!win) return
    try {
      if (win.location.href === 'about:blank') win.location.href = target
    } catch {
      win.location.href = target
    }
    win.focus()
  }

  const entries: NavEntry[] = canUseApp(currentUser)
    ? [
        { href: '/home', label: 'Home', icon: Home },
        ...(can('call_history.view') ? [{ href: '/call-history', label: 'Call History', icon: PhoneCall }] : []),
        ...(can('interactions.view') ? [{ href: '/interactions', label: 'Interactions', icon: Brain }] : []),
        ...(can('voicemail.view') ? [{ href: '/voicemail', label: 'Voicemail', icon: Inbox }] : []),
        ...(can('account_settings.view') ? [{ href: '/settings/account', label: 'Account Settings', icon: User }] : []),
      ]
    : []

  const companies = (currentUser?.accessibleAccounts || []).filter((account) => account.accountId)
  const isMultiCompanyUser = !platformAdmin && companies.length > 1
  const activeCompany = companies.find((account) => account.accountId === selectedCompanyAccountId)
    || currentUser?.defaultMembership
    || companies.find((account) => account.accountId === currentUser?.accountId)
    || null
  const filteredCompanies = companies.filter((account) => {
    const query = searchQuery.trim().toLowerCase()
    return !query || account.accountName.toLowerCase().includes(query)
  })

  const handleSelectCompany = async (accountId: string) => {
    try {
      setIsSwitchingCompany(true)
      await apiClient.post('/api/v1/user/switch-account', { accountId })
      selectCompanyAccount(accountId)
      setDropdownOpen(false)
      setSearchQuery('')
      hardNavigate('/home')
    } finally {
      setIsSwitchingCompany(false)
    }
  }

  const email = session?.user?.email || 'User'
  const accountLine = activeCompany?.accountName || currentUser?.companyName || 'Your account'
  const nameLine = [currentUser?.firstName, currentUser?.lastName].filter(Boolean).join(' ').trim() || 'User'

  const footer = isMultiCompanyUser ? (
    <div ref={dropdownRef}>
      <div
        className={`${styles.userInfo} ${styles.userInfoClickable}`}
        onClick={() => setDropdownOpen(!dropdownOpen)}
        role="button"
        tabIndex={0}
      >
        <div className={styles.userAvatar}>{email.charAt(0).toUpperCase()}</div>
        <div className={styles.userDetails}>
          <div className={styles.userAccountLine}>{accountLine}</div>
          <div className={styles.userNameLine}>{nameLine}</div>
          <div className={styles.userEmailLine}>{email}</div>
        </div>
        <ChevronDown className={`${styles.userChevron} ${dropdownOpen ? styles.chevronExpanded : ''}`} size={16} />
      </div>

      {dropdownOpen && (
        <div className={styles.userDropdown}>
          <div className={styles.userDropdownSearch}>
            <Search size={14} />
            <input
              type="text"
              placeholder="Search accounts..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className={styles.userDropdownList}>
            {filteredCompanies.length === 0 ? (
              <div className={styles.userDropdownEmpty}>No accounts found</div>
            ) : (
              filteredCompanies.map((account) => (
                <button
                  key={account.accountId}
                  className={`${styles.userDropdownItem} ${activeCompany?.accountId === account.accountId ? styles.selected : ''}`}
                  disabled={isSwitchingCompany}
                  onClick={() => handleSelectCompany(account.accountId)}
                >
                  <div className={styles.userDropdownAvatar}>{account.accountName.charAt(0).toUpperCase()}</div>
                  <div className={styles.userDropdownDetails}>
                    <div className={styles.userDropdownEmail}>{account.accountName}</div>
                    <div className={styles.userDropdownPlan}>
                      {account.role}{account.isDefault ? ' · Default' : ''}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  ) : (
    <UserCard title={accountLine} name={nameLine} email={email} />
  )

  return (
    <SidebarFrame footer={footer} onSignOut={clearCompanyAccount}>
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
      <NavLinks entries={entries} pathname={pathname} />
      {platformAdmin && (
        <Link href="/console/accounts" className={styles.navItem}>
          <LayoutDashboard className={styles.navIcon} size={18} strokeWidth={1.8} />
          <span className={styles.navLabel}>Console</span>
        </Link>
      )}
    </SidebarFrame>
  )
}
