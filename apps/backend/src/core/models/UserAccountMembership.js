import { query } from '../../config/database.ts';
import { BadRequestError, NotFoundError } from '../../utils/errors.ts';

const TENANT_ROLE_VALUES = ['account_owner', 'account_admin', 'user'];

function mapMembershipRow(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    accountId: row.account_id,
    siteId: row.site_id || null,
    role: row.role || 'user',
    isDefault: row.is_default === true,
    accountName: row.account_name || '',
    accountStatus: row.account_status || 'active',
    siteName: row.site_name || '',
    siteTimezone: row.site_timezone || 'UTC',
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

function assertTenantRole(role) {
  if (!TENANT_ROLE_VALUES.includes(role)) {
    throw new BadRequestError(`Invalid tenant role. Must be one of: ${TENANT_ROLE_VALUES.join(', ')}`);
  }
}

async function resolveMembershipRows(userId) {
  const result = await query(
    `WITH explicit_memberships AS (
       SELECT
         m.user_id,
         m.account_id,
         m.site_id,
         m.role,
         m.is_default,
         m.created_at,
         m.updated_at
       FROM user_account_memberships m
       WHERE m.user_id = $1
     ),
     fallback_membership AS (
       SELECT
         u.id AS user_id,
         u.account_id,
         u.site_id,
         u.role,
         CASE
           WHEN EXISTS (
             SELECT 1
             FROM explicit_memberships em
             WHERE em.is_default = true
           ) THEN false
           ELSE true
         END AS is_default,
         u.created_at,
         u.updated_at
       FROM users u
       WHERE u.id = $1
         AND u.account_id IS NOT NULL
         AND u.role IN ('account_owner', 'account_admin', 'user')
         AND NOT EXISTS (
           SELECT 1
           FROM explicit_memberships em
           WHERE em.account_id = u.account_id
         )
     ),
     memberships AS (
       SELECT * FROM explicit_memberships
       UNION ALL
       SELECT * FROM fallback_membership
     )
     SELECT
       memberships.*,
       a.name AS account_name,
       a.status AS account_status,
       s.name AS site_name,
       s.timezone AS site_timezone
     FROM memberships
     JOIN accounts a ON a.id = memberships.account_id
     LEFT JOIN sites s ON s.id = memberships.site_id
     ORDER BY memberships.is_default DESC, a.name ASC, memberships.created_at ASC`,
    [userId]
  );
  return result.rows;
}

async function setDefaultFlags(userId, accountId) {
  await query(
    `UPDATE user_account_memberships
     SET is_default = CASE WHEN account_id = $2 THEN true ELSE false END,
         updated_at = NOW()
     WHERE user_id = $1`,
    [userId, accountId]
  );
}

async function getPrimarySiteId(accountId) {
  if (!accountId) return null;
  const result = await query(
    `SELECT id
     FROM sites
     WHERE account_id = $1
     ORDER BY is_primary DESC, created_at ASC
     LIMIT 1`,
    [accountId]
  );
  return result.rows[0]?.id || null;
}

async function getTenantUserContext(userId) {
  const result = await query(
    `SELECT id, account_id, site_id, role
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [userId]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('User');
  }

  const row = result.rows[0];
  return {
    userId: row.id,
    accountId: row.account_id || null,
    siteId: row.site_id || null,
    role: row.role || 'user',
  };
}

async function updateUserActiveAccount(userId, membership, { persistDefault = false } = {}) {
  if (!membership?.accountId) {
    throw new BadRequestError('No account membership selected');
  }

  const siteId = membership.siteId || await getPrimarySiteId(membership.accountId);
  await query(
    `UPDATE users
     SET account_id = $2,
         site_id = $3,
         role = $4,
         updated_at = NOW()
     WHERE id = $1`,
    [userId, membership.accountId, siteId, membership.role]
  );

  if (persistDefault) {
    await setDefaultFlags(userId, membership.accountId);
  }
}

async function ensureCurrentAccountIsExplicitMembership(userId) {
  const currentUser = await getTenantUserContext(userId);
  if (!currentUser.accountId || !TENANT_ROLE_VALUES.includes(currentUser.role)) {
    return;
  }

  const existingMembership = await query(
    `SELECT 1
     FROM user_account_memberships
     WHERE user_id = $1
       AND account_id = $2
     LIMIT 1`,
    [userId, currentUser.accountId]
  );

  if (existingMembership.rows.length > 0) {
    return;
  }

  const hasExplicitDefault = await query(
    `SELECT 1
     FROM user_account_memberships
     WHERE user_id = $1
       AND is_default = true
     LIMIT 1`,
    [userId]
  );

  await query(
    `INSERT INTO user_account_memberships (
       user_id,
       account_id,
       site_id,
       role,
       is_default,
       created_at,
       updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, NOW(), NOW()
     )
     ON CONFLICT (user_id, account_id) DO NOTHING`,
    [
      userId,
      currentUser.accountId,
      currentUser.siteId,
      currentUser.role,
      hasExplicitDefault.rows.length === 0,
    ]
  );
}

async function syncUserActiveMembership(userId, preferredAccountId = null, { persistDefault = false } = {}) {
  const memberships = await UserAccountMembership.listByUserId(userId);
  if (memberships.length === 0) {
    throw new BadRequestError('A user must keep at least one account membership');
  }

  const currentUser = await getTenantUserContext(userId);
  const nextMembership =
    (preferredAccountId
      ? memberships.find((membership) => membership.accountId === preferredAccountId)
      : null)
    || (currentUser.accountId
      ? memberships.find((membership) => membership.accountId === currentUser.accountId)
      : null)
    || memberships.find((membership) => membership.isDefault)
    || memberships[0];

  await updateUserActiveAccount(userId, nextMembership, { persistDefault });
  return nextMembership;
}

export class UserAccountMembership {
  static TENANT_ROLE_VALUES = TENANT_ROLE_VALUES;

  static mapRow(row) {
    return mapMembershipRow(row);
  }

  static async ensurePrimaryMembership(userId) {
    const rows = await resolveMembershipRows(userId);
    if (rows.length === 0) {
      return [];
    }

    const currentDefault = rows.find((row) => row.is_default);
    if (currentDefault) {
      return rows.map(mapMembershipRow);
    }

    const fallback = rows[0];
    await this.upsert({
      userId,
      accountId: fallback.account_id,
      siteId: fallback.site_id || null,
      role: fallback.role || 'user',
      isDefault: true,
    });
    const refreshed = await resolveMembershipRows(userId);
    return refreshed.map(mapMembershipRow);
  }

  static async listByUserId(userId) {
    const rows = await resolveMembershipRows(userId);
    return rows.map(mapMembershipRow);
  }

  static async findByUserAndAccount(userId, accountId) {
    const memberships = await this.listByUserId(userId);
    return memberships.find((membership) => membership.accountId === accountId) || null;
  }

  static async findDefaultByUserId(userId) {
    const memberships = await this.listByUserId(userId);
    return memberships.find((membership) => membership.isDefault) || memberships[0] || null;
  }

  static async listByAccountId(accountId) {
    const result = await query(
      `WITH explicit_memberships AS (
         SELECT
           m.user_id,
           m.account_id,
           m.site_id,
           m.role,
           m.is_default,
           m.created_at,
           m.updated_at
         FROM user_account_memberships m
         WHERE m.account_id = $1
       ),
       fallback_memberships AS (
         SELECT
           u.id AS user_id,
           u.account_id,
           u.site_id,
           u.role,
           CASE
             WHEN EXISTS (
               SELECT 1
               FROM explicit_memberships em
               WHERE em.user_id = u.id
             ) THEN false
             ELSE true
           END AS is_default,
           u.created_at,
           u.updated_at
         FROM users u
         WHERE u.account_id = $1
           AND u.role IN ('account_owner', 'account_admin', 'user')
           AND NOT EXISTS (
             SELECT 1
             FROM explicit_memberships em
             WHERE em.user_id = u.id
           )
       ),
       memberships AS (
         SELECT * FROM explicit_memberships
         UNION ALL
         SELECT * FROM fallback_memberships
       )
       SELECT
         memberships.*,
         u.email,
         u.first_name,
         u.last_name,
         u.can_use_app,
         u.created_at AS user_created_at,
         u.updated_at AS user_updated_at,
         s.name AS site_name,
         a.status AS account_status
       FROM memberships
       JOIN users u ON u.id = memberships.user_id
       JOIN accounts a ON a.id = memberships.account_id
       LEFT JOIN sites s ON s.id = memberships.site_id
       ORDER BY
         CASE memberships.role
           WHEN 'account_owner' THEN 0
           WHEN 'account_admin' THEN 1
           ELSE 2
         END,
         COALESCE(u.first_name, u.email) ASC`,
      [accountId]
    );
    return result.rows;
  }

  static async upsert({ userId, accountId, siteId = null, role, isDefault = false }) {
    assertTenantRole(role);
    await ensureCurrentAccountIsExplicitMembership(userId);

    const currentUser = await getTenantUserContext(userId);
    const activeAccountIdBefore = currentUser.accountId || null;

    const siteCheck = siteId
      ? await query(
          `SELECT id
           FROM sites
           WHERE id = $1
             AND account_id = $2
           LIMIT 1`,
          [siteId, accountId]
        )
      : null;

    if (siteCheck && siteCheck.rows.length === 0) {
      throw new BadRequestError('Selected site does not belong to this account');
    }

    await query(
      `INSERT INTO user_account_memberships (
         user_id,
         account_id,
         site_id,
         role,
         is_default,
         created_at,
         updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, NOW(), NOW()
       )
       ON CONFLICT (user_id, account_id) DO UPDATE SET
         site_id = EXCLUDED.site_id,
         role = EXCLUDED.role,
         is_default = EXCLUDED.is_default,
         updated_at = NOW()`,
      [userId, accountId, siteId, role, isDefault]
    );

    if (isDefault) {
      await setDefaultFlags(userId, accountId);
    }

    const membership = await this.findByUserAndAccount(userId, accountId);
    if (!membership) {
      throw new NotFoundError('User account membership');
    }

    await syncUserActiveMembership(userId, activeAccountIdBefore, { persistDefault: false });
    return membership;
  }

  static async remove(userId, accountId) {
    await ensureCurrentAccountIsExplicitMembership(userId);

    const memberships = await this.listByUserId(userId);
    const target = memberships.find((membership) => membership.accountId === accountId);
    if (!target) {
      throw new NotFoundError('User account membership');
    }
    if (memberships.length <= 1) {
      throw new BadRequestError('A user must keep at least one account membership');
    }

    const currentUser = await getTenantUserContext(userId);
    const activeAccountIdBefore = currentUser.accountId || null;

    await query(
      `DELETE FROM user_account_memberships
       WHERE user_id = $1
         AND account_id = $2`,
      [userId, accountId]
    );

    const remaining = await this.listByUserId(userId);
    const nextDefault = target.isDefault
      ? remaining[0]
      : remaining.find((membership) => membership.isDefault) || remaining[0];

    if (!nextDefault) {
      throw new BadRequestError('A user must keep at least one account membership');
    }

    if (target.isDefault) {
      await setDefaultFlags(userId, nextDefault.accountId);
    }

    const preferredActiveAccountId =
      activeAccountIdBefore && activeAccountIdBefore !== accountId
        ? activeAccountIdBefore
        : nextDefault.accountId;

    return syncUserActiveMembership(userId, preferredActiveAccountId, { persistDefault: false });
  }

  static async switchActiveAccount(userId, accountId, { persistDefault = true } = {}) {
    await ensureCurrentAccountIsExplicitMembership(userId);

    const membership = await this.findByUserAndAccount(userId, accountId);
    if (!membership) {
      throw new BadRequestError('You do not have access to that account');
    }
    await updateUserActiveAccount(userId, membership, { persistDefault });
    return this.findByUserAndAccount(userId, accountId);
  }
}
