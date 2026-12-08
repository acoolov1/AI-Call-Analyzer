import { User } from '../models/User.js';
import { Account } from '../models/Account.js';
import { Site } from '../models/Site.js';
import { isPlatformRole } from '../../utils/roles.ts';

// Home summary.
//
// The live, PBX-derived metrics (call activity, extension presence, voicemail counts) are
// resolved per tenant and will be populated as those components are built. Until then this
// returns a valid summary shape with zeroed live KPIs so the Home UI renders cleanly and the
// account/user context (names, timezone) is still resolved from the core DB.

export class HomeSummaryService {
  static async resolveView(req) {
    const requestedUserId = String(req.query?.userId || '').trim() || null;
    const requestedAccountId = String(req.query?.accountId || '').trim() || null;

    if (isPlatformRole(req.user?.role)) {
      if (!requestedUserId && !requestedAccountId) {
        return {
          viewType: 'empty',
          role: req.user.role,
          context: null,
          message: 'Open an account from the console to see its home page.',
          warnings: [],
        };
      }

      const targetUserId = requestedUserId || await User.getPreferredUserIdByAccountId(requestedAccountId);
      if (!targetUserId) {
        const [account, primarySite] = await Promise.all([
          requestedAccountId ? Account.findAdminById(requestedAccountId) : null,
          requestedAccountId ? Site.findPrimaryByAccountId(requestedAccountId) : null,
        ]);
        const accountName = account?.name || null;
        const siteTimezone = primarySite?.timezone || 'UTC';
        return {
          targetUser: {
            id: `account:${requestedAccountId}`,
            email: '',
            role: 'account_admin',
            accountId: requestedAccountId,
            accountName,
            firstName: '',
            lastName: '',
            timezone: siteTimezone,
            activeMembership: primarySite ? { siteTimezone } : null,
            defaultMembership: primarySite ? { siteTimezone } : null,
          },
          userId: null,
          accountId: requestedAccountId,
        };
      }

      const targetUser = await User.findById(targetUserId);
      const scopedMembership = requestedAccountId
        ? (targetUser.accessibleAccounts || []).find((membership) => membership.accountId === requestedAccountId) || null
        : null;
      const resolvedAccountId = requestedAccountId || scopedMembership?.accountId || targetUser.accountId;
      const resolvedAccountName = scopedMembership?.accountName || targetUser.accountName || null;
      const resolvedSiteTimezone =
        scopedMembership?.siteTimezone
        || targetUser.activeMembership?.siteTimezone
        || targetUser.defaultMembership?.siteTimezone
        || targetUser.timezone
        || 'UTC';

      return {
        targetUser: {
          ...targetUser,
          accountId: resolvedAccountId,
          accountName: resolvedAccountName,
          role: scopedMembership?.role || targetUser.role,
          activeMembership: scopedMembership || targetUser.activeMembership || null,
          timezone: requestedAccountId ? resolvedSiteTimezone : targetUser.timezone,
        },
        userId: targetUser.id,
        accountId: resolvedAccountId,
      };
    }

    const targetUser = await User.findById(req.user.id);
    return {
      targetUser,
      userId: targetUser.id,
      accountId: targetUser.accountId,
    };
  }

  static async getSummary(req) {
    const resolved = await this.resolveView(req);
    if (resolved.viewType === 'empty') {
      return resolved;
    }

    const { targetUser, accountId } = resolved;
    const timeZone = targetUser?.timezone
      || targetUser?.activeMembership?.siteTimezone
      || targetUser?.defaultMembership?.siteTimezone
      || 'UTC';

    const context = {
      accountId,
      accountName: targetUser.accountName || null,
      viewedUserId: targetUser.id,
      viewedUserName: [targetUser.firstName, targetUser.lastName].filter(Boolean).join(' ').trim() || targetUser.email,
      timeZone,
    };

    const isAccountView = isPlatformRole(req.user?.role)
      || targetUser.role === 'account_owner'
      || targetUser.role === 'account_admin';

    if (isAccountView) {
      return {
        viewType: 'account',
        role: targetUser.role,
        context,
        kpis: {
          extensionsTotal: 0,
          extensionsOnline: 0,
          newVoicemails: 0,
          callsToday: 0,
          missedCallsToday: 0,
        },
        interactionKpis: null,
        recentCalls: [],
        secondary: { teamMembers: [] },
        warnings: [],
      };
    }

    return {
      viewType: 'user',
      role: targetUser.role,
      context,
      kpis: {
        myExtension: null,
        myExtensionCount: 0,
        myCallsToday: 0,
        myMissedCallsToday: 0,
        myNewVoicemails: 0,
      },
      interactionKpis: null,
      recentCalls: [],
      secondary: { teamMembers: [] },
      warnings: [],
    };
  }
}
