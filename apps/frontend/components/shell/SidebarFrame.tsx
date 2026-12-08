'use client'

import Image from 'next/image'
import Link from 'next/link'
import { signOut } from 'next-auth/react'
import { LogOut, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import styles from './Sidebar.module.css'

export interface NavEntry {
  href: string
  label: string
  icon: LucideIcon
  /** Match only this exact path (e.g. a section's index page). */
  exact?: boolean
}

export function isNavActive(pathname: string | null, entry: NavEntry): boolean {
  if (!pathname) return false
  if (entry.exact) return pathname === entry.href
  return pathname === entry.href || pathname.startsWith(`${entry.href}/`)
}

export function NavLinks({ entries, pathname }: { entries: NavEntry[]; pathname: string | null }) {
  return (
    <>
      {entries.map((entry) => {
        const active = isNavActive(pathname, entry)
        const Icon = entry.icon
        return (
          <Link
            key={entry.href}
            href={entry.href}
            className={`${styles.navItem} ${active ? styles.active : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <Icon className={styles.navIcon} size={18} strokeWidth={1.8} />
            <span className={styles.navLabel}>{entry.label}</span>
          </Link>
        )
      })}
    </>
  )
}

export function NavSection({ title, entries, pathname }: { title: string; entries: NavEntry[]; pathname: string | null }) {
  if (entries.length === 0) return null
  return (
    <>
      <div className={styles.navSectionTitle}>{title}</div>
      <NavLinks entries={entries} pathname={pathname} />
    </>
  )
}

/** Static identity card for the sidebar footer. */
export function UserCard({ title, name, email }: { title: string; name: string; email: string }) {
  return (
    <div className={styles.userInfo}>
      <div className={styles.userAvatar}>{(email || title || 'U').charAt(0).toUpperCase()}</div>
      <div className={styles.userDetails}>
        <div className={styles.userAccountLine}>{title}</div>
        <div className={styles.userNameLine}>{name}</div>
        <div className={styles.userEmailLine}>{email}</div>
      </div>
    </div>
  )
}

/** Sidebar chrome shared by the user app and the console: logo, nav area, footer with sign out. */
export function SidebarFrame({
  children,
  footer,
  onSignOut,
}: {
  children: ReactNode
  footer: ReactNode
  onSignOut?: () => void
}) {
  return (
    <div className={styles.sidebar}>
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarLogo}>
          <Image src="/wisecalllogo7.PNG" alt="WiseCall" width={1615} height={528} priority className={styles.sidebarLogoImg} />
        </div>
      </div>

      <nav className={styles.sidebarNav}>{children}</nav>

      <div className={styles.sidebarFooter}>
        <div className={styles.userSelectorWrapper}>{footer}</div>
        <button
          className={styles.logoutBtn}
          onClick={() => {
            onSignOut?.()
            signOut({ callbackUrl: '/login' })
          }}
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
