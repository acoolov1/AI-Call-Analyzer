'use client'

import Link from 'next/link'
import { type ReactNode, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import {
  Inbox,
  Phone,
  PhoneCall,
  PhoneMissed,
  Radio,
  Clock3,
  CalendarCheck,
  CalendarX,
  RefreshCw,
  AlertTriangle,
  Flame,
} from 'lucide-react'
import { useUser } from '@/hooks/use-user'
import { useHomeSummary } from '@/hooks/use-home-summary'
import { useTenantAccountId } from '@/contexts/TenantScopeContext'
import type { AccountHomeMember, AccountHomeSummary, HomeRecentCall, UserHomeSummary } from '@wisecall/types'
import { canUseApp, isAdmin } from '@/lib/permissions'
import { apiErrorMessage } from '@/lib/api-errors'
import {
  NO_EXTENSION_BANNER_MESSAGE,
  NO_EXTENSION_MESSAGE,
} from '@/lib/scope-messages'
import styles from './HomeDashboard.module.css'

function formatDuration(totalSeconds: number) {
  const safe = Math.max(0, Number(totalSeconds) || 0)
  if (!safe) return '0s'
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  if (!minutes) return `${seconds}s`
  if (!seconds) return `${minutes}m`
  return `${minutes}m ${seconds}s`
}

function formatCallTime(occurredAt: string | null, timeZone: string) {
  if (!occurredAt) return 'Unknown time'
  const date = new Date(occurredAt)
  if (Number.isNaN(date.getTime())) return 'Unknown time'

  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function SummaryCard({
  icon,
  label,
  value,
}: {
  icon: ReactNode
  label: string
  value: string | number
}) {
  return (
    <div className={styles.summaryCard}>
      <div className={styles.summaryIcon}>{icon}</div>
      <div className={styles.summaryBody}>
        <div className={styles.summaryLabel}>{label}</div>
        <div className={styles.summaryValue}>{value}</div>
      </div>
    </div>
  )
}

function SummarySectionHeader({ label }: { label: string }) {
  return (
    <div className={styles.summarySectionHeader}>
      <span className={styles.summarySectionLabel}>{label}</span>
      <div className={styles.summarySectionLine} />
    </div>
  )
}

function RecentCallsSection({
  calls,
  timeZone,
  emptyText,
}: {
  calls: HomeRecentCall[]
  timeZone: string
  emptyText: string
}) {
  const inConsole = useTenantAccountId() !== null
  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className={styles.panelTitle}>Recent Calls</h2>
        </div>
        {!inConsole && (
          <Link href="/call-history" className={styles.panelLink}>
            Open call history
          </Link>
        )}
      </div>

      {calls.length === 0 ? (
        <div className={styles.emptyInline}>{emptyText}</div>
      ) : (
        <div className={styles.callList}>
          {calls.map((call) => (
            <div className={styles.callItem} key={call.id}>
              <div className={styles.callMain}>
                <div className={styles.callTitleRow}>
                  <div className={styles.callTitle}>{call.title}</div>
                  {call.disposition !== 'ANSWERED' ? (
                    <span className={`${styles.callStatus} ${styles.callStatusMissed}`}>Missed</span>
                  ) : null}
                </div>
                <div className={styles.callSubtitle}>{call.subtitle}</div>
              </div>
              <div className={styles.callMeta}>
                <div>{formatCallTime(call.occurredAt, timeZone)}</div>
                <div>{formatDuration(call.durationSeconds)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function initialsForMember(member: AccountHomeMember) {
  const parts = String(member.fullName || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const initials = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() || '').join('')
  return initials || '?'
}

function TeamSnapshotSection({
  teamMembers,
  emptyText,
  primaryLink,
  secondaryLink,
}: {
  teamMembers: AccountHomeMember[]
  emptyText: string
  primaryLink: { href: string; label: string }
  secondaryLink: { href: string; label: string }
}) {
  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className={styles.panelTitle}>Team Snapshot</h2>
        </div>
      </div>

      {teamMembers.length > 0 ? (
        <div className={styles.memberList}>
          {teamMembers.map((member) => (
            <div className={styles.memberRow} key={member.id}>
              <div className={styles.memberIdentity}>
                <div className={styles.memberAvatar}>{initialsForMember(member)}</div>
                <div className={styles.memberText}>
                  <div className={styles.memberName}>{member.fullName}</div>
                  <div className={styles.memberEmail}>{member.email}</div>
                </div>
              </div>
              <span className={`${styles.statusBadge} ${member.isOnline ? styles.statusOnline : styles.statusOffline}`}>
                {member.isOnline ? 'Online' : 'Offline'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.emptyInline}>{emptyText}</div>
      )}

      <div className={styles.quickLinks}>
        <Link href={primaryLink.href} className={styles.ghostBtn}>{primaryLink.label}</Link>
        <Link href={secondaryLink.href} className={styles.ghostBtn}>{secondaryLink.label}</Link>
      </div>
    </section>
  )
}

// Voicemail is not yet wired to the Asterisk stack. Keep the Home panel in place with a
// neutral empty state; the full Asterisk-backed voicemail UI will be reconnected here later.
function HomeVoicemailSection() {
  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className={styles.panelTitle}>My Voicemail</h2>
        </div>
      </div>
      <div className={styles.emptyInline}>No voicemail messages yet.</div>
    </section>
  )
}

function AccountHome({
  summary,
}: {
  summary: AccountHomeSummary
}) {
  const tenantAccountId = useTenantAccountId()
  const tenantBase = tenantAccountId ? `/console/accounts/${tenantAccountId}` : null
  return (
    <>
      <SummarySectionHeader label="Phone System" />
      <div className={`${styles.summaryGrid} ${styles.summaryGridFive}`}>
        <SummaryCard icon={<Phone size={20} />} label="Extensions" value={summary.kpis.extensionsTotal} />
        <SummaryCard icon={<Radio size={20} />} label="Online Now" value={summary.kpis.extensionsOnline} />
        <SummaryCard icon={<Inbox size={20} />} label="New Voicemails" value={summary.kpis.newVoicemails} />
        <SummaryCard icon={<PhoneCall size={20} />} label="Calls Today" value={summary.kpis.callsToday} />
        <SummaryCard icon={<PhoneMissed size={20} />} label="Missed Calls Today" value={summary.kpis.missedCallsToday} />
      </div>

      {summary.interactionKpis && (
        <>
          <SummarySectionHeader label="AI Insights" />
          <div className={`${styles.summaryGrid} ${styles.summaryGridFive}`}>
            <SummaryCard icon={<CalendarCheck size={20} />} label="Bookings Today" value={summary.interactionKpis.bookingsToday} />
            <SummaryCard icon={<CalendarX size={20} />} label="Cancelations Today" value={summary.interactionKpis.cancelationsToday} />
            <SummaryCard icon={<RefreshCw size={20} />} label="Rescheduled Today" value={summary.interactionKpis.rescheduledToday} />
            <SummaryCard icon={<AlertTriangle size={20} />} label="Issues Today" value={summary.interactionKpis.issuesToday} />
            <SummaryCard icon={<Flame size={20} />} label="Urgent Topics" value={summary.interactionKpis.urgentTopicsToday} />
          </div>
        </>
      )}

      <div className={styles.contentGrid}>
        <RecentCallsSection
          calls={summary.recentCalls}
          timeZone={summary.context.timeZone}
          emptyText="No recent calls matched the current account scope."
        />

        <div className={styles.sideColumn}>
          <HomeVoicemailSection />

          <TeamSnapshotSection
            teamMembers={summary.secondary.teamMembers}
            emptyText="No account users are available for this snapshot yet."
            primaryLink={tenantBase ? { href: `${tenantBase}/extensions`, label: 'Extensions' } : { href: '/call-history', label: 'Call History' }}
            secondaryLink={tenantBase ? { href: `${tenantBase}/users`, label: 'Users' } : { href: '/voicemail', label: 'Voicemail' }}
          />
        </div>
      </div>
    </>
  )
}

function UserHome({
  summary,
}: {
  summary: UserHomeSummary
}) {
  return (
    <>
      <SummarySectionHeader label="Phone System" />
      <div className={`${styles.summaryGrid} ${styles.summaryGridFour}`}>
        <SummaryCard
          icon={<Phone size={20} />}
          label="My Extension"
          value={summary.kpis.myExtension || '—'}
        />
        <SummaryCard icon={<PhoneCall size={20} />} label="My Calls Today" value={summary.kpis.myCallsToday} />
        <SummaryCard icon={<PhoneMissed size={20} />} label="Missed Calls Today" value={summary.kpis.myMissedCallsToday} />
        <SummaryCard icon={<Inbox size={20} />} label="New Voicemails" value={summary.kpis.myNewVoicemails} />
      </div>

      {summary.interactionKpis && (
        <>
          <SummarySectionHeader label="AI Insights" />
          <div className={`${styles.summaryGrid} ${styles.summaryGridFive}`}>
            <SummaryCard icon={<CalendarCheck size={20} />} label="Bookings Today" value={summary.interactionKpis.bookingsToday} />
            <SummaryCard icon={<CalendarX size={20} />} label="Cancelations Today" value={summary.interactionKpis.cancelationsToday} />
            <SummaryCard icon={<RefreshCw size={20} />} label="Rescheduled Today" value={summary.interactionKpis.rescheduledToday} />
            <SummaryCard icon={<AlertTriangle size={20} />} label="Issues Today" value={summary.interactionKpis.issuesToday} />
            <SummaryCard icon={<Flame size={20} />} label="Urgent Topics" value={summary.interactionKpis.urgentTopicsToday} />
          </div>
        </>
      )}

      <div className={styles.contentGrid}>
        <RecentCallsSection
          calls={summary.recentCalls}
          timeZone={summary.context.timeZone}
          emptyText={
            summary.kpis.myExtensionCount === 0
              ? NO_EXTENSION_MESSAGE
              : 'No recent calls matched this user’s PBX identity.'
          }
        />

        <div className={styles.sideColumn}>
          <HomeVoicemailSection />

          <TeamSnapshotSection
            teamMembers={summary.secondary.teamMembers}
            emptyText="No account users are available for this snapshot yet."
            primaryLink={{ href: '/call-history', label: 'Call History' }}
            secondaryLink={{ href: '/voicemail', label: 'Voicemail' }}
          />
        </div>
      </div>
    </>
  )
}

/** Home dashboard: the logged-in user's home, or the managed account's home in the console. */
export default function HomeDashboard() {
  const { status } = useSession()
  const router = useRouter()
  const { data: currentUser, isLoading: isUserLoading } = useUser()
  const hasHomeAccess = useMemo(() => canUseApp(currentUser), [currentUser])
  const isPageLoading = status === 'loading' || isUserLoading
  const { data: summary, isLoading, error } = useHomeSummary(status === 'authenticated' && hasHomeAccess)
  // A regular user with no extension assigned yet: show one clear message instead of the
  // generic "provisioning" banner (which masks the real reason) or technical warnings.
  const hasNoExtension = useMemo(
    () => summary?.viewType === 'user' && (summary as UserHomeSummary).kpis.myExtensionCount === 0,
    [summary]
  )
  const shouldShowProvisioningNotice = useMemo(
    () => !isAdmin(currentUser) && !hasNoExtension && (summary?.warnings || []).length > 0,
    [currentUser, hasNoExtension, summary?.warnings]
  )

  if (isPageLoading || (status === 'authenticated' && hasHomeAccess && isLoading && !summary)) {
    return (
      <>
        <div className={styles.homeContainer}>
          <div className={styles.loadingState}>Loading Home...</div>
        </div>
      </>
    )
  }

  if (status === 'unauthenticated') {
    router.replace('/login')
    return null
  }

  if (!hasHomeAccess) {
    router.replace('/login')
    return null
  }

  const title =
    summary?.viewType === 'account'
      ? (summary.context.accountName || summary.context.viewedUserName)
      : summary?.viewType === 'user'
        ? summary.context.viewedUserName
        : 'Home'

  // Same friendly, client-facing subtitle for every dashboard view (account + user).
  const subtitle =
    summary?.viewType === 'account' || summary?.viewType === 'user'
      ? 'A quick look at your calls and voicemail.'
      : ''

  return (
    <>
      <div className={styles.homeContainer}>
        <div className={styles.pageHeader}>
          <div>
            <h1 className={styles.pageTitle}>{title}</h1>
            {subtitle ? <p className={styles.pageSubtitle}>{subtitle}</p> : null}
          </div>
        </div>

        {error ? (
          <div className={`${styles.notification} ${styles.notificationError}`}>
            {apiErrorMessage(error, 'Failed to load home summary.')}
          </div>
        ) : null}

        {hasNoExtension ? (
          <div className={`${styles.notification} ${styles.notificationWarning}`}>
            {NO_EXTENSION_BANNER_MESSAGE}
          </div>
        ) : shouldShowProvisioningNotice ? (
          <div className={`${styles.notification} ${styles.notificationWarning}`}>
            We are provisioning your service
          </div>
        ) : (
          (summary?.warnings || []).map((warning) => (
            <div className={`${styles.notification} ${styles.notificationWarning}`} key={warning}>
              {warning}
            </div>
          ))
        )}

        {summary?.viewType === 'empty' ? (
          <div className={styles.emptyState}>
            <Clock3 size={18} />
            <div className={styles.emptyStateTitle}>No account selected</div>
            <p>{summary.message}</p>
          </div>
        ) : summary?.viewType === 'account' ? (
          <AccountHome summary={summary} />
        ) : summary?.viewType === 'user' ? (
          <UserHome summary={summary} />
        ) : null}
      </div>
    </>
  )
}
