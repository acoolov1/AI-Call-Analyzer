import { AccountSettings } from '../models/AccountSettings.js';
import { User } from '../models/User.js';
import { Account } from '../models/Account.js';
import { Site } from '../models/Site.js';
import { Extension } from '../models/Extension.js';
import { VoicemailMessage } from '../models/VoicemailMessage.js';
import { FreePbxCdrService } from '../../pbx/freepbx/services/freepbx-cdr.service.js';
import { FreepbxExtensionsOverviewService } from '../../pbx/freepbx/services/freepbx-extensions-overview.service.js';
import { FreePbxVoicemailService } from '../../pbx/freepbx/services/freepbx-voicemail.service.js';
import { ExtensionDisplayNameService } from './extension-display-name.service.js';
import { Interaction } from '../models/Interaction.js';
import { hasPermission } from '../../utils/require-permission.js';
import { logger } from '../../utils/logger.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_CALL_LIMIT = 6;
const RECENT_CALL_LOOKBACK_DAYS = 30;

function resolveHomeTimeZone(settings, targetUser) {
  const userTimeZone = String(targetUser?.timezone || '').trim();
  if (userTimeZone) return userTimeZone;

  const siteTimeZone =
    String(targetUser?.activeMembership?.siteTimezone || '').trim()
    || String(targetUser?.defaultMembership?.siteTimezone || '').trim();
  if (siteTimeZone) return siteTimeZone;

  const pbxTimeZone = String(settings?.pbx_timezone || '').trim();
  if (pbxTimeZone) return pbxTimeZone;

  return 'UTC';
}

function parseAnsweredExtensionFromDstChannel(dstchannel) {
  const text = String(dstchannel || '').trim();
  if (!text) return '';
  const match = text.match(/(?:PJSIP|SIP)\/(\d{2,10})(?:-|$)/i);
  return match?.[1] ? String(match[1]).trim() : '';
}

function formatDateInTimeZone(date, timeZone) {
  return FreePbxCdrService.formatDateInTimeZone(date, timeZone || 'UTC');
}

function buildDateWindow(timeZone, recentDays = 1) {
  const now = new Date();
  const today = formatDateInTimeZone(now, timeZone);
  const recentStart = formatDateInTimeZone(new Date(now.getTime() - ((recentDays - 1) * DAY_MS)), timeZone);
  return {
    today,
    recentStart,
  };
}

function classifyDirection(row, extensionSet) {
  const hasExtension = (value) => extensionSet.has(String(value || '').trim());
  const answeredExtension = parseAnsweredExtensionFromDstChannel(row?.dstchannel);
  const src = String(row?.cnum || row?.src || '').trim();
  const dst = String(answeredExtension || row?.dst || '').trim();
  const did = String(row?.did || '').trim();
  const dcontext = String(row?.dcontext || '').trim().toLowerCase();

  const srcExt = hasExtension(src);
  const dstExt = hasExtension(dst);

  if (srcExt && dstExt) return 'internal';
  if (srcExt && !dstExt) return 'outbound';
  if (!srcExt && (dstExt || did || dcontext.startsWith('from-trunk') || dcontext.startsWith('ext-'))) {
    return 'inbound';
  }

  return 'unknown';
}

function normalizeScopedPbxCall(row, extensionSet, timeZone) {
  const callerNumber = String(row?.callerNumber || row?.cnum || row?.src || '').trim();
  const answeredExtension = parseAnsweredExtensionFromDstChannel(row?.dstchannel);
  const calleeNumber = String(row?.calleeNumber || row?.dst || '').trim();
  const dialedNumber = String(row?.dialedNumber || row?.did || calleeNumber).trim();
  const occurredAt = row?.occurredAt ? String(row.occurredAt) : null;
  const localDate = occurredAt ? formatDateInTimeZone(new Date(occurredAt), timeZone) : null;

  return {
    id: String(row?.uniqueid || ''),
    uniqueId: String(row?.uniqueid || ''),
    occurredAt,
    localDate,
    timestamp: Number(row?.timestamp || 0),
    callerName: String(row?.callerName || '').trim(),
    callerNumber,
    calleeNumber,
    calleeName: String(row?.calleeName || row?.dst_cnam || '').trim(),
    dialedNumber,
    answeredExtension,
    disposition: String(row?.disposition || '').trim().toUpperCase(),
    duration: Number(row?.duration || 0),
    billsec: Number(row?.billsec || 0),
    direction: classifyDirection(row, extensionSet),
    hasRecording: Boolean(String(row?.recordingfile || '').trim()),
  };
}

function toRecentCallItem(call) {
  const directionLabel =
    call.direction === 'inbound'
      ? 'Inbound'
      : call.direction === 'outbound'
        ? 'Outbound'
        : call.direction === 'internal'
          ? 'Internal'
          : 'Call';

  const primaryName = call.sourceLabel || call.callerName || call.callerNumber || 'Unknown caller';
  const target = call.targetLabel || call.answeredExtension || call.calleeNumber || call.dialedNumber || null;

  return {
    id: call.id,
    occurredAt: call.occurredAt,
    direction: call.direction,
    directionLabel,
    disposition: call.disposition || 'UNKNOWN',
    callerName: call.callerName || null,
    callerNumber: call.callerNumber || null,
    calleeName: call.calleeName || null,
    calleeNumber: call.calleeNumber || null,
    answeredExtension: call.answeredExtension || null,
    title: primaryName,
    subtitle: target ? `${directionLabel} to ${target}` : directionLabel,
    durationSeconds: call.billsec || call.duration || 0,
  };
}

function resolveRecentCallSourceLabel(call, displayNameByExtension) {
  const map = displayNameByExtension instanceof Map ? displayNameByExtension : new Map();
  const extension = String(call?.callerNumber || '').trim();
  if (!/^\d+$/.test(extension)) return null;
  if (!map.has(extension)) return null;

  const displayName = String(map.get(extension) || '').trim();
  return displayName ? `${extension} ${displayName}` : extension;
}

function resolveRecentCallTargetLabel(call, displayNameByExtension) {
  const map = displayNameByExtension instanceof Map ? displayNameByExtension : new Map();
  const candidates = [
    String(call?.answeredExtension || '').trim(),
    String(call?.calleeNumber || '').trim(),
    String(call?.dialedNumber || '').trim(),
  ].filter(Boolean);

  for (const extension of candidates) {
    if (!/^\d+$/.test(extension)) continue;
    if (!map.has(extension)) continue;
    const displayName = String(map.get(extension) || '').trim();
    return displayName ? `${extension} ${displayName}` : extension;
  }

  return candidates[0] || null;
}

function buildExtensionSet(extensionNumbers) {
  return new Set(
    (Array.isArray(extensionNumbers) ? extensionNumbers : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  );
}

async function fetchScopedCalls({
  settings,
  extensionSet,
  timeZone,
  startDate,
  endDate,
  limit = null,
}) {
  const rows = await FreePbxCdrService.listScopedCalls({
    startDate,
    endDate,
    timeZone,
    limit,
    freepbxSettings: settings,
    extensionNumbers: Array.from(extensionSet),
  });

  return rows
    .map((row) => normalizeScopedPbxCall(row, extensionSet, timeZone))
    .filter((call) => Boolean(call.occurredAt))
    .sort((a, b) => {
      const aMs = Date.parse(String(a.occurredAt || '')) || 0;
      const bMs = Date.parse(String(b.occurredAt || '')) || 0;
      return bMs - aMs;
    });
}

async function fetchScopedCallSummary({ settings, extensionNumbers, timeZone, displayNameByExtension = null }) {
  const extensionSet = buildExtensionSet(extensionNumbers);
  if (extensionSet.size === 0) {
    return {
      callsToday: 0,
      missedCallsToday: 0,
      recentCalls: [],
    };
  }

  const { today, recentStart } = buildDateWindow(timeZone, RECENT_CALL_LOOKBACK_DAYS);
  const [todayCalls, recentCalls] = await Promise.all([
    fetchScopedCalls({
      settings,
      extensionSet,
      timeZone,
      startDate: today,
      endDate: today,
    }),
    fetchScopedCalls({
      settings,
      extensionSet,
      timeZone,
      startDate: recentStart,
      endDate: today,
      limit: RECENT_CALL_LIMIT,
    }),
  ]);

  const missedCallsToday = todayCalls.filter(
    (call) => call.direction === 'inbound' && call.disposition !== 'ANSWERED'
  ).length;

  return {
    callsToday: todayCalls.length,
    missedCallsToday,
    recentCalls: recentCalls
      .map((call) => ({
        ...call,
        sourceLabel: resolveRecentCallSourceLabel(call, displayNameByExtension),
        targetLabel: resolveRecentCallTargetLabel(call, displayNameByExtension),
      }))
      .map(toRecentCallItem),
  };
}

function summarizeExtensions(overview) {
  const extensions = Array.isArray(overview?.extensions) ? overview.extensions : [];
  return {
    total: Number(overview?.totalCount || extensions.length || 0),
    online: extensions.filter((extension) => extension?.status === 'online').length,
    extensionNumbers: extensions.map((extension) => String(extension?.extensionId || '').trim()).filter(Boolean),
  };
}

function summarizeCachedExtensionScope(extensions) {
  const rows = Array.isArray(extensions) ? extensions : [];
  return rows
    .map((extension) => String(extension?.extNumber || '').trim())
    .filter(Boolean);
}

function filterExtensionsToAccount(extensions, accountId) {
  const targetAccountId = String(accountId || '').trim();
  if (!targetAccountId) return [];
  return (Array.isArray(extensions) ? extensions : []).filter(
    (extension) => String(extension?.accountId || '').trim() === targetAccountId
  );
}

function buildAccountTeamMembers(members, overview) {
  const liveExtensions = Array.isArray(overview?.extensions) ? overview.extensions : [];
  const statusByExtension = new Map(
    liveExtensions.map((extension) => [
      String(extension?.extensionId || '').trim(),
      String(extension?.status || 'offline').trim().toLowerCase(),
    ])
  );

  return (Array.isArray(members) ? members : [])
    .map((member) => {
      const fullName = [member?.firstName, member?.lastName].filter(Boolean).join(' ').trim();
      const memberExtensions = Array.isArray(member?.extensions) ? member.extensions : [];
      const extensionNumbers = memberExtensions
        .map((extension) => String(extension?.extNumber || '').trim())
        .filter(Boolean);
      const primaryExtensionNumber = extensionNumbers[0] || '';
      const primaryExtensionLabel = memberExtensions
        .map((extension) => {
          const extNumber = String(extension?.extNumber || '').trim();
          if (!extNumber) return '';
          const extDisplayName = String(extension?.name || '').trim();
          return extDisplayName ? `${extNumber} ${extDisplayName}` : extNumber;
        })
        .find(Boolean);

      const isOnline = extensionNumbers.some((extensionNumber) => statusByExtension.get(extensionNumber) === 'online');
      const sortNumber = /^\d+$/.test(primaryExtensionNumber) ? Number(primaryExtensionNumber) : Number.POSITIVE_INFINITY;
      const displayName = primaryExtensionLabel || fullName || String(member?.email || 'Unknown user');

      return {
        id: String(member?.id || ''),
        fullName: displayName,
        email: String(member?.email || ''),
        isOnline,
        sortNumber,
      };
    })
    .sort((a, b) => {
      if (a.sortNumber !== b.sortNumber) {
        return a.sortNumber - b.sortNumber;
      }
      return a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' });
    })
    .map(({ sortNumber, ...member }) => member);
}

async function buildAccountSummary({
  accountId,
  targetUser,
  settings,
  timeZone,
  canViewInteractions,
  viewerUserId = null,
  preferViewerExtensionRecentCalls = false,
}) {
  const warnings = [];
  const overviewPromise = FreepbxExtensionsOverviewService.getOverview({ accountId, freepbxSettings: settings });
  const teamMembersPromise = User.listByAccountId(accountId);
  const cachedExtensionsPromise = Extension.findByAccount(accountId);
  const extensionDisplayNamesPromise = ExtensionDisplayNameService.listDisplayNamesByAccount(accountId);
  const voicemailContext = FreePbxVoicemailService.getVoicemailConfig(settings).context;
  const unreadVoicemailsPromise = VoicemailMessage.countUnreadByAccount(accountId, voicemailContext);

  let interactionKpisPromise = null;
  if (canViewInteractions && accountId) {
    const { today } = buildDateWindow(timeZone);
    const todayStart = FreePbxCdrService.localDateBoundaryToUtc(today, timeZone, false);
    const todayEnd = FreePbxCdrService.localDateBoundaryToUtc(today, timeZone, true);
    interactionKpisPromise = Interaction.countTodayMetricsByAccountId(accountId, todayStart, todayEnd);
  }

  const liveCallAccessOk = FreePbxCdrService.hasSshMysqlAccess(settings);
  let callSummary = { callsToday: 0, missedCallsToday: 0, recentCalls: [] };
  const viewerExtensionsPromise =
    preferViewerExtensionRecentCalls && viewerUserId
      ? Extension.findByUser(viewerUserId)
      : Promise.resolve([]);

  const [cachedExtensionsResult, viewerExtensionsResult] = await Promise.allSettled([
    cachedExtensionsPromise,
    viewerExtensionsPromise,
  ]);
  const cachedExtensionNumbers = cachedExtensionsResult.status === 'fulfilled'
    ? summarizeCachedExtensionScope(cachedExtensionsResult.value)
    : [];
  const viewerExtensionNumbers = viewerExtensionsResult.status === 'fulfilled'
    ? summarizeCachedExtensionScope(filterExtensionsToAccount(viewerExtensionsResult.value, accountId))
    : [];
  const recentCallExtensionNumbers = viewerExtensionNumbers.length > 0
    ? viewerExtensionNumbers
    : cachedExtensionNumbers;

  let callSummaryPromise = null;
  if (liveCallAccessOk && recentCallExtensionNumbers.length > 0) {
    callSummaryPromise = fetchScopedCallSummary({
      settings,
      extensionNumbers: recentCallExtensionNumbers,
      timeZone,
      displayNameByExtension: await extensionDisplayNamesPromise,
    });
  }

  const [overviewResult, teamMembers, unreadVoicemails] = await Promise.allSettled([
    overviewPromise,
    teamMembersPromise,
    unreadVoicemailsPromise,
  ]);

  const overview =
    overviewResult.status === 'fulfilled'
      ? summarizeExtensions(overviewResult.value)
      : { total: 0, online: 0, extensionNumbers: [] };

  if (overviewResult.status === 'rejected') {
    warnings.push('Live extension status is currently unavailable.');
    logger.warn({ accountId, error: overviewResult.reason?.message }, 'Failed to build extension overview for home summary');
  }

  if (liveCallAccessOk) {
    const [callsResult] = await Promise.allSettled([
      callSummaryPromise || Promise.resolve({ callsToday: 0, missedCallsToday: 0, recentCalls: [] }),
    ]);

    if (callsResult.status === 'fulfilled') {
      callSummary = callsResult.value;
    } else {
      warnings.push('Live call history is currently unavailable.');
      logger.warn({ accountId, error: callsResult.reason?.message }, 'Failed to load SSH/MySQL call summary for account home');
    }

    if (cachedExtensionsResult.status === 'rejected') {
      warnings.push('Saved extension mappings are currently unavailable.');
      logger.warn({ accountId, error: cachedExtensionsResult.reason?.message }, 'Failed to load cached account extensions for home call summary');
    } else if (cachedExtensionNumbers.length === 0) {
      warnings.push('Call activity will appear after extensions have been synced.');
    }
  } else {
    warnings.push('FreePBX SSH access is required for live call data.');
  }

  const members = teamMembers.status === 'fulfilled' ? teamMembers.value : [];
  if (teamMembers.status === 'rejected') {
    logger.warn({ accountId, error: teamMembers.reason?.message }, 'Failed to load team members for home summary');
  }

  const unreadVoicemailCount = unreadVoicemails.status === 'fulfilled' ? unreadVoicemails.value : 0;
  if (unreadVoicemails.status === 'rejected') {
    logger.warn({ accountId, error: unreadVoicemails.reason?.message }, 'Failed to load unread voicemail count for home summary');
  }

  const teamSnapshotMembers = buildAccountTeamMembers(
    members,
    overviewResult.status === 'fulfilled' ? overviewResult.value : null
  );

  let interactionKpis = null;
  if (interactionKpisPromise) {
    try {
      const metrics = await interactionKpisPromise;
      interactionKpis = {
        bookingsToday: metrics.bookings,
        cancelationsToday: metrics.cancelations,
        rescheduledToday: metrics.rescheduled,
        issuesToday: metrics.issues,
        urgentTopicsToday: metrics.urgent_topics,
      };
    } catch (error) {
      logger.warn({ accountId, error: error?.message }, 'Failed to load interaction metrics for account home');
    }
  }

  return {
    viewType: 'account',
    role: targetUser.role,
    context: {
      accountId,
      accountName: targetUser.accountName || null,
      viewedUserId: targetUser.id,
      viewedUserName: [targetUser.firstName, targetUser.lastName].filter(Boolean).join(' ').trim() || targetUser.email,
      timeZone,
    },
    kpis: {
      extensionsTotal: overview.total,
      extensionsOnline: overview.online,
      newVoicemails: unreadVoicemailCount,
      callsToday: callSummary.callsToday,
      missedCallsToday: callSummary.missedCallsToday,
    },
    interactionKpis,
    recentCalls: callSummary.recentCalls,
    secondary: {
      teamMembers: teamSnapshotMembers,
    },
    warnings,
  };
}

async function buildUserSummary({ userId, accountId, targetUser, settings, timeZone, canViewInteractions }) {
  const warnings = [];

  let interactionKpisPromise = null;
  if (canViewInteractions) {
    const { today } = buildDateWindow(timeZone);
    const todayStart = FreePbxCdrService.localDateBoundaryToUtc(today, timeZone, false);
    const todayEnd = FreePbxCdrService.localDateBoundaryToUtc(today, timeZone, true);
    interactionKpisPromise = Interaction.countTodayMetricsByUserId(userId, todayStart, todayEnd);
  }

  const [extensions, overviewResult, teamMembersResult] = await Promise.all([
    Extension.findByUser(userId),
    accountId
      ? FreepbxExtensionsOverviewService.getOverview({ accountId, freepbxSettings: settings })
          .then((value) => ({ status: 'fulfilled', value }))
          .catch((reason) => ({ status: 'rejected', reason }))
      : Promise.resolve({ status: 'fulfilled', value: null }),
    accountId
      ? User.listByAccountId(accountId)
          .then((value) => ({ status: 'fulfilled', value }))
          .catch((reason) => ({ status: 'rejected', reason }))
      : Promise.resolve({ status: 'fulfilled', value: [] }),
  ]);
  const extensionDisplayNames = accountId
    ? await ExtensionDisplayNameService.listDisplayNamesByAccount(accountId)
    : new Map();

  const currentAccountExtensions = filterExtensionsToAccount(extensions, accountId);
  const extensionNumbers = summarizeCachedExtensionScope(currentAccountExtensions);
  // Regular users are strictly scoped to their OWN attached extensions. No fallback to
  // the whole account — a user with no extension assigned sees no call activity.
  const recentCallExtensionNumbers = extensionNumbers;
  const primaryExtension = extensionNumbers[0] || null;

  const voicemailContext = FreePbxVoicemailService.getVoicemailConfig(settings).context;
  const unreadVoicemails = await VoicemailMessage.countUnreadByUser(userId, voicemailContext);

  const liveCallAccessOk = FreePbxCdrService.hasSshMysqlAccess(settings);
  let callSummary = { callsToday: 0, missedCallsToday: 0, recentCalls: [] };

  if (liveCallAccessOk) {
    try {
      callSummary = await fetchScopedCallSummary({
        settings,
        extensionNumbers: recentCallExtensionNumbers,
        timeZone,
        displayNameByExtension: extensionDisplayNames,
      });
    } catch (error) {
      warnings.push('Live call history is currently unavailable.');
      logger.warn({ userId, error: error?.message }, 'Failed to load SSH/MySQL call summary for user home');
    }
    if (extensionNumbers.length === 0) {
      warnings.push('Call activity will appear once an extension is assigned to you.');
    }
  } else {
    warnings.push('FreePBX SSH access is required for live call data.');
  }

  const teamMembers = teamMembersResult.status === 'fulfilled' ? teamMembersResult.value : [];
  if (teamMembersResult.status === 'rejected') {
    logger.warn({ accountId, userId, error: teamMembersResult.reason?.message }, 'Failed to load team members for user home summary');
  }

  if (overviewResult.status === 'rejected') {
    warnings.push('Live extension status is currently unavailable.');
    logger.warn({ accountId, userId, error: overviewResult.reason?.message }, 'Failed to build extension overview for user home summary');
  }

  const teamSnapshotMembers = buildAccountTeamMembers(
    teamMembers,
    overviewResult.status === 'fulfilled' ? overviewResult.value : null
  );

  let interactionKpis = null;
  if (interactionKpisPromise) {
    try {
      const metrics = await interactionKpisPromise;
      interactionKpis = {
        bookingsToday: metrics.bookings,
        cancelationsToday: metrics.cancelations,
        rescheduledToday: metrics.rescheduled,
        issuesToday: metrics.issues,
        urgentTopicsToday: metrics.urgent_topics,
      };
    } catch (error) {
      logger.warn({ userId, error: error?.message }, 'Failed to load interaction metrics for user home');
    }
  }

  return {
    viewType: 'user',
    role: targetUser.role,
    context: {
      accountId,
      accountName: targetUser.accountName || null,
      viewedUserId: targetUser.id,
      viewedUserName: [targetUser.firstName, targetUser.lastName].filter(Boolean).join(' ').trim() || targetUser.email,
      timeZone,
    },
    kpis: {
      myExtension: primaryExtension,
      myExtensionCount: extensionNumbers.length,
      myCallsToday: callSummary.callsToday,
      myMissedCallsToday: callSummary.missedCallsToday,
      myNewVoicemails: unreadVoicemails,
    },
    interactionKpis,
    recentCalls: callSummary.recentCalls,
    secondary: {
      teamMembers: teamSnapshotMembers,
    },
    warnings,
  };
}

export class HomeSummaryService {
  static async resolveView(req) {
    const requestedUserId = String(req.query?.userId || '').trim() || null;
    const requestedAccountId = String(req.query?.accountId || '').trim() || null;

    if (req.user?.role === 'super_admin') {
      if (!requestedUserId && !requestedAccountId) {
        return {
          viewType: 'empty',
          role: 'super_admin',
          context: null,
          message: 'Select an account from the sidebar to preview the new client home page.',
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

    const { targetUser, userId, accountId } = resolved;
    const settings = accountId ? await AccountSettings.getFreepbxSettings(accountId) : null;
    const timeZone = resolveHomeTimeZone(settings, targetUser);
    const canViewInteractions = await hasPermission(req, 'interactions.view');
    const isSuperAdminPreview = req.user?.role === 'super_admin';

    if (isSuperAdminPreview) {
      return buildAccountSummary({
        accountId,
        targetUser,
        settings,
        timeZone,
        canViewInteractions,
        viewerUserId: null,
        preferViewerExtensionRecentCalls: false,
      });
    }

    if (targetUser.role === 'account_owner' || targetUser.role === 'account_admin') {
      return buildAccountSummary({
        accountId,
        targetUser,
        settings,
        timeZone,
        canViewInteractions,
        viewerUserId: userId,
        preferViewerExtensionRecentCalls: true,
      });
    }

    return buildUserSummary({ userId, accountId, targetUser, settings, timeZone, canViewInteractions });
  }
}
