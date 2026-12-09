import { User } from '../models/User.js';
import { Account } from '../models/Account.js';
import { Site } from '../models/Site.js';

// Home summary.
//
// The live, PBX-derived metrics (call activity, extension presence, voicemail counts) are
// resolved per tenant and will be populated as those components are built. Until then this
// returns a valid summary shape with zeroed live KPIs so the Home UI renders cleanly and the
// account/user context (names, timezone) is still resolved from the core DB.

export class HomeSummaryService {
  static async resolveView(req) {
    const { accountId } = req.user;

    if (req.user.isPlatformStaff) {
      if (!accountId) {
        return {
          viewType: 'empty',
          role: req.user.role,
          context: null,
          message: 'Open an account from the console to see its home page.',
          warnings: [],
        };
      }

      // Staff see the account through its preferred member, in the account's local time.
      const targetUserId = await User.getPreferredUserIdByAccountId(accountId);
      if (!targetUserId) {
        const [account, primarySite] = await Promise.all([
          Account.findAdminById(accountId),
          Site.findPrimaryByAccountId(accountId),
        ]);
        return {
          targetUser: {
            id: `account:${accountId}`,
            email: '',
            role: 'account_admin',
            accountId,
            accountName: account?.name || null,
            firstName: '',
            lastName: '',
            timezone: primarySite?.timezone || 'UTC',
          },
          userId: null,
          accountId,
        };
      }

      const targetUser = await User.findById(targetUserId, { accountId });
      return {
        targetUser: { ...targetUser, timezone: targetUser.membership?.siteTimezone || targetUser.timezone },
        userId: targetUser.id,
        accountId,
      };
    }

    const targetUser = await User.findById(req.user.id, { accountId });
    return { targetUser, userId: targetUser.id, accountId };
  }

  static async getSummary(req) {
    const resolved = await this.resolveView(req);
    if (resolved.viewType === 'empty') {
      return resolved;
    }

    const { targetUser, accountId } = resolved;
    const timeZone = targetUser?.timezone || 'UTC';

    const context = {
      accountId,
      accountName: targetUser.accountName || null,
      viewedUserId: targetUser.id,
      viewedUserName: [targetUser.firstName, targetUser.lastName].filter(Boolean).join(' ').trim() || targetUser.email,
      timeZone,
    };

    const isAccountView = req.user.isPlatformStaff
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
