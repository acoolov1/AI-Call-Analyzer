import { query } from '../../config/database.js';
import { encryptSecret, decryptSecret } from '../../utils/crypto.js';

export class Extension {
  // ── Account-scoped queries (new primary interface) ──

  static async findByAccount(accountId) {
    const result = await query(
      `SELECT e.*,
              (
                SELECT json_build_object(
                  'userId', ue.user_id,
                  'email', u.email,
                  'firstName', u.first_name,
                  'lastName', u.last_name,
                  'isPrimary', ue.is_primary
                )
                FROM user_extensions ue
                JOIN users u ON u.id = ue.user_id
                WHERE ue.extension_id = e.id
                ORDER BY ue.is_primary DESC, u.first_name ASC
                LIMIT 1
              ) AS assigned_user
       FROM extensions e
       WHERE e.account_id = $1
       ORDER BY e.ext_number`,
      [accountId]
    );
    return result.rows.map(this.mapRow);
  }

  static async findByAccountAndExtNumber(accountId, extNumber) {
    const result = await query(
      `SELECT * FROM extensions
       WHERE account_id = $1 AND ext_number = $2
       LIMIT 1`,
      [accountId, String(extNumber)]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  // ── User-scoped convenience wrappers (for backward compat) ──

  static async findByUser(userId) {
    const result = await query(
      `SELECT e.* FROM extensions e
       JOIN user_extensions ue ON ue.extension_id = e.id
       WHERE ue.user_id = $1
       ORDER BY e.ext_number`,
      [userId]
    );
    return result.rows.map(this.mapRow);
  }

  static async findByUserAndExtNumber(userId, extNumber) {
    const result = await query(
      `SELECT e.* FROM extensions e
       JOIN user_extensions ue ON ue.extension_id = e.id
       WHERE ue.user_id = $1 AND e.ext_number = $2
       LIMIT 1`,
      [userId, String(extNumber)]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  /**
   * Mailbox numbers (ext_number) for a user's attached extensions that have voicemail
   * access enabled, scoped to a single account. Used to decide whether a regular user's
   * voicemail page should sync at all and, if so, exactly which mailboxes to sync
   * (per-user scoped sync). Account scoping matters: the same user can be attached to
   * extensions in multiple accounts, and a sync must only touch the active account's.
   */
  static async findVoicemailMailboxNumbersForUser(userId, accountId) {
    if (!userId || !accountId) return [];
    const result = await query(
      `SELECT e.ext_number
       FROM extensions e
       JOIN user_extensions ue ON ue.extension_id = e.id
       WHERE ue.user_id = $1
         AND e.account_id = $2
         AND e.vm_enabled = true
         AND e.ext_number IS NOT NULL
         AND e.ext_number <> ''
       ORDER BY e.ext_number`,
      [String(userId), String(accountId)]
    );
    return result.rows.map((r) => String(r.ext_number).trim()).filter(Boolean);
  }

  /**
   * All attached extension NUMBERS for a user within a given account (regardless of the
   * voicemail setting). Used to scope call history to a regular user's own extensions.
   * Account-scoped because a user can be attached to extensions in multiple accounts.
   */
  static async findExtensionNumbersForUser(userId, accountId) {
    if (!userId || !accountId) return [];
    const result = await query(
      `SELECT e.ext_number
       FROM extensions e
       JOIN user_extensions ue ON ue.extension_id = e.id
       WHERE ue.user_id = $1
         AND e.account_id = $2
         AND e.ext_number IS NOT NULL
         AND e.ext_number <> ''
       ORDER BY e.ext_number`,
      [String(userId), String(accountId)]
    );
    return result.rows.map((r) => String(r.ext_number).trim()).filter(Boolean);
  }

  /**
   * All voicemail-enabled extension NUMBERS for an account that match a given extension
   * TYPE (user / department / common_area / room). Used by the voicemail auto-delete job
   * to resolve the set of mailboxes a per-type retention rule applies to.
   */
  static async findVoicemailMailboxNumbersByType(accountId, type) {
    if (!accountId || !type) return [];
    const result = await query(
      `SELECT e.ext_number
       FROM extensions e
       WHERE e.account_id = $1
         AND COALESCE(e.type, 'user') = $2
         AND e.vm_enabled = true
         AND e.ext_number IS NOT NULL
         AND e.ext_number <> ''
       ORDER BY e.ext_number`,
      [String(accountId), String(type)]
    );
    return result.rows.map((r) => String(r.ext_number).trim()).filter(Boolean);
  }

  // ── Upsert (account-scoped) ──

  static async upsertPbx(accountId, data, { seenAt = new Date(), siteId = null } = {}) {
    const extNumber = String(data.extNumber ?? data.extensionId ?? '').trim();
    const name = data.name !== undefined ? (data.name != null ? String(data.name) : null) : undefined;
    const outboundCid = data.outboundCid !== undefined ? (data.outboundCid != null ? String(data.outboundCid) : null) : undefined;
    const tech = data.tech !== undefined ? (data.tech != null ? String(data.tech) : null) : undefined;
    const dial = data.dial !== undefined ? (data.dial != null ? String(data.dial) : null) : undefined;
    const vmEnabled = data.vmEnabled !== undefined ? (data.vmEnabled != null ? Boolean(data.vmEnabled) : null) : undefined;
    const sipSecret = data.sipSecret !== undefined ? (data.sipSecret != null ? String(data.sipSecret) : null) : undefined;
    const type = data.type !== undefined ? String(data.type) : undefined;

    const result = await query(
      `INSERT INTO extensions
         (account_id, site_id, ext_number, type,
          name, outbound_cid, tech, dial, vm_enabled, sip_secret,
          last_seen_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())
       ON CONFLICT (account_id, ext_number) DO UPDATE SET
         site_id = COALESCE(EXCLUDED.site_id, extensions.site_id),
         type = COALESCE(EXCLUDED.type, extensions.type),
         name = COALESCE(EXCLUDED.name, extensions.name),
         outbound_cid = COALESCE(EXCLUDED.outbound_cid, extensions.outbound_cid),
         tech = COALESCE(EXCLUDED.tech, extensions.tech),
         dial = COALESCE(EXCLUDED.dial, extensions.dial),
         vm_enabled = COALESCE(EXCLUDED.vm_enabled, extensions.vm_enabled),
         sip_secret = COALESCE(EXCLUDED.sip_secret, extensions.sip_secret),
         last_seen_at = EXCLUDED.last_seen_at,
         updated_at = NOW()
       RETURNING *`,
      [accountId, siteId, extNumber, type, name, outboundCid, tech, dial, vmEnabled, sipSecret, seenAt.toISOString()]
    );

    return this.mapRow(result.rows[0]);
  }

  /**
   * Batch upsert all extensions in a single transaction (account-scoped).
   * Inserts/updates every extension, stamps last_seen_at, then deletes stale rows.
   */
  static async batchUpsertPbx(accountId, extensions, { seenAt = new Date(), siteId = null } = {}) {
    if (!Array.isArray(extensions) || extensions.length === 0) {
      await query(
        `DELETE FROM extensions
         WHERE account_id = $1
           AND (last_seen_at IS NULL OR last_seen_at < $2::timestamptz)`,
        [accountId, seenAt.toISOString()]
      );
      return;
    }

    const seenIso = seenAt.toISOString();
    const valueClauses = [];
    const params = [accountId, siteId]; // $1, $2
    let idx = 3;

    for (const e of extensions) {
      const extNumber = String(e.extNumber ?? e.extensionId ?? '').trim();
      const name = e.name != null ? String(e.name) : null;
      const outboundCid = e.outboundCid != null ? String(e.outboundCid) : null;
      const tech = e.tech != null ? String(e.tech) : null;
      const dial = e.dial != null ? String(e.dial) : null;
      const vmEnabled = e.vmEnabled != null ? Boolean(e.vmEnabled) : null;
      const sipSecret = (e.sipSecret ?? e.extPassword) != null ? String(e.sipSecret ?? e.extPassword) : null;

      valueClauses.push(
        `($1, $2, $${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4}, $${idx + 5}, $${idx + 6}, $${idx + 7}::timestamptz, NOW(), NOW())`
      );
      params.push(extNumber, name, outboundCid, tech, dial, vmEnabled, sipSecret, seenIso);
      idx += 8;
    }

    await query('BEGIN');
    try {
      await query(
        `INSERT INTO extensions
           (account_id, site_id, ext_number, name, outbound_cid, tech, dial, vm_enabled, sip_secret, last_seen_at, created_at, updated_at)
         VALUES ${valueClauses.join(', ')}
         ON CONFLICT (account_id, ext_number) DO UPDATE SET
           site_id = COALESCE(EXCLUDED.site_id, extensions.site_id),
           name = COALESCE(EXCLUDED.name, extensions.name),
           outbound_cid = COALESCE(EXCLUDED.outbound_cid, extensions.outbound_cid),
           tech = COALESCE(EXCLUDED.tech, extensions.tech),
           dial = COALESCE(EXCLUDED.dial, extensions.dial),
           vm_enabled = COALESCE(EXCLUDED.vm_enabled, extensions.vm_enabled),
           sip_secret = COALESCE(EXCLUDED.sip_secret, extensions.sip_secret),
           last_seen_at = EXCLUDED.last_seen_at,
           updated_at = NOW()`,
        params
      );

      await query(
        `DELETE FROM extensions
         WHERE account_id = $1
           AND (last_seen_at IS NULL OR last_seen_at < $2::timestamptz)`,
        [accountId, seenIso]
      );

      await query('COMMIT');
    } catch (err) {
      await query('ROLLBACK');
      throw err;
    }
  }

  /**
   * Bulk update the WiseCall-only `type` column for a set of extensions in one account.
   * Does NOT touch the PBX (FreePBX has no concept of user/room/department/common_area).
   * Returns the affected internal extension ids so callers can clear related rows
   * (e.g. user_extensions when moving off 'user').
   */
  static async bulkSetTypeByAccountAndExtNumbers(accountId, extNumbers, newType) {
    if (!Array.isArray(extNumbers) || extNumbers.length === 0) return [];
    if (!['user', 'department', 'common_area', 'room'].includes(newType)) {
      throw new Error(`Invalid extension type: ${newType}`);
    }
    const valid = extNumbers.map((n) => String(n).trim()).filter((n) => /^\d+$/.test(n));
    if (valid.length === 0) return [];
    const placeholders = valid.map((_, i) => `$${i + 3}`).join(', ');
    const result = await query(
      `UPDATE extensions
          SET type = $2, updated_at = NOW()
        WHERE account_id = $1
          AND ext_number IN (${placeholders})
        RETURNING id, ext_number, type`,
      [accountId, newType, ...valid]
    );
    return result.rows.map((r) => ({
      id: r.id,
      extNumber: r.ext_number,
      type: r.type,
    }));
  }

  static async deleteByAccountAndExtNumber(accountId, extNumber) {
    const result = await query(
      `DELETE FROM extensions WHERE account_id = $1 AND ext_number = $2 RETURNING id`,
      [accountId, String(extNumber)]
    );
    return result.rowCount > 0;
  }

  static async deleteByAccountAndExtNumbers(accountId, extNumbers) {
    if (!Array.isArray(extNumbers) || extNumbers.length === 0) return 0;
    const valid = extNumbers.map((n) => String(n).trim()).filter((n) => /^\d+$/.test(n));
    if (valid.length === 0) return 0;
    const placeholders = valid.map((_, i) => `$${i + 2}`).join(', ');
    const result = await query(
      `DELETE FROM extensions WHERE account_id = $1 AND ext_number IN (${placeholders})`,
      [accountId, ...valid]
    );
    return result?.rowCount || 0;
  }

  static async deleteMissingSince(accountId, sinceIso) {
    const result = await query(
      `DELETE FROM extensions
       WHERE account_id = $1
         AND (last_seen_at IS NULL OR last_seen_at < $2::timestamptz)`,
      [accountId, String(sinceIso)]
    );
    return result?.rowCount || 0;
  }

  /**
   * Update the WiseCall-managed `voicemail_to_email` field on a single extension.
   * Decoupled from `upsertPbx` so that PBX syncs never overwrite this value.
   * Pass `null` to clear.
   */
  static async updateVoicemailToEmail(accountId, extensionId, email) {
    const normalized = email == null ? null : String(email);
    const result = await query(
      `UPDATE extensions
         SET voicemail_to_email = $3, updated_at = NOW()
       WHERE id = $2 AND account_id = $1
       RETURNING *`,
      [accountId, extensionId, normalized]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  /**
   * Update the WiseCall-managed per-extension webphone provisioning state. Decoupled from
   * `upsertPbx` so PBX syncs never touch it. The SIP secret is encrypted at rest. Keyed by
   * account + ext_number. Any field left `undefined` is preserved; pass `null` to clear.
   */
  static async updateWebphone(accountId, extNumber, patch = {}) {
    const sets = [];
    const params = [accountId, String(extNumber)];
    let i = 3;
    const add = (col, val) => { sets.push(`${col} = $${i}`); params.push(val); i += 1; };

    if (patch.enabled !== undefined) add('webphone_enabled', Boolean(patch.enabled));
    if (patch.webrtcExt !== undefined) add('webphone_webrtc_ext', patch.webrtcExt == null ? null : String(patch.webrtcExt));
    if (patch.sipSecret !== undefined) add('webphone_sip_secret', patch.sipSecret == null ? null : encryptSecret(String(patch.sipSecret)));
    if (patch.status !== undefined) add('webphone_status', patch.status == null ? null : String(patch.status));
    if (patch.provisionedAt !== undefined) add('webphone_provisioned_at', patch.provisionedAt == null ? null : patch.provisionedAt);
    if (patch.pairPrevFollowme !== undefined) {
      const val = patch.pairPrevFollowme == null
        ? null
        : (typeof patch.pairPrevFollowme === 'string' ? patch.pairPrevFollowme : JSON.stringify(patch.pairPrevFollowme));
      add('webphone_pair_prev_followme', val);
    }

    if (sets.length === 0) return this.findByAccountAndExtNumber(accountId, extNumber);

    const result = await query(
      `UPDATE extensions
          SET ${sets.join(', ')}, updated_at = NOW()
        WHERE account_id = $1 AND ext_number = $2
        RETURNING *`,
      params
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  /** Internal: decrypted + parsed webphone config for one extension row. */
  static toWebphoneConfig(row) {
    if (!row) return null;
    let secret = null;
    try { secret = row.webphone_sip_secret ? decryptSecret(row.webphone_sip_secret) : null; } catch { secret = null; }
    let prevFollowme = null;
    try { prevFollowme = row.webphone_pair_prev_followme ? JSON.parse(row.webphone_pair_prev_followme) : null; } catch { prevFollowme = null; }
    return {
      id: row.id,
      accountId: row.account_id || null,
      extNumber: row.ext_number,
      name: row.name ?? null,
      enabled: row.webphone_enabled ?? false,
      webrtcExt: row.webphone_webrtc_ext || null,
      sipSecret: secret,
      status: row.webphone_status || null,
      provisionedAt: row.webphone_provisioned_at ? row.webphone_provisioned_at.toISOString() : null,
      pairPrevFollowme: prevFollowme,
    };
  }

  /** Full webphone config (incl. decrypted secret) for a single extension. Internal use. */
  static async getWebphoneConfig(accountId, extNumber) {
    const result = await query(
      `SELECT * FROM extensions WHERE account_id = $1 AND ext_number = $2 LIMIT 1`,
      [accountId, String(extNumber)]
    );
    return result.rows.length ? this.toWebphoneConfig(result.rows[0]) : null;
  }

  /**
   * The webphone-enabled extension owned by a user within an account (incl. decrypted
   * secret), used to build the user-scoped dialer credentials. 1:1 ext↔user in practice;
   * if a user holds multiple, the primary (then lowest ext) wins.
   */
  static async findWebphoneEnabledByUser(userId, accountId) {
    if (!userId || !accountId) return null;
    const result = await query(
      `SELECT e.* FROM extensions e
       JOIN user_extensions ue ON ue.extension_id = e.id
       WHERE ue.user_id = $1
         AND e.account_id = $2
         AND e.webphone_enabled = true
       ORDER BY ue.is_primary DESC, e.ext_number ASC
       LIMIT 1`,
      [String(userId), String(accountId)]
    );
    return result.rows.length ? this.toWebphoneConfig(result.rows[0]) : null;
  }

  /** Webrtc extension numbers for an account (used to hide them from the overview list). */
  static async findWebphoneWebrtcExtNumbers(accountId) {
    if (!accountId) return [];
    const result = await query(
      `SELECT webphone_webrtc_ext FROM extensions
        WHERE account_id = $1 AND webphone_webrtc_ext IS NOT NULL AND webphone_webrtc_ext <> ''`,
      [String(accountId)]
    );
    return result.rows.map((r) => String(r.webphone_webrtc_ext).trim()).filter(Boolean);
  }

  /**
   * Desk-extension → webphone (webrtc) extension pairs for every webphone-enabled extension
   * in an account. This is the authoritative "robust list" used to expand ring-group member
   * lists so a paired webphone also rings on ring-group calls (which bypass Follow-Me).
   * Returns [{ deskExt, webrtcExt }].
   */
  static async findWebphonePairs(accountId) {
    if (!accountId) return [];
    const result = await query(
      `SELECT ext_number, webphone_webrtc_ext FROM extensions
        WHERE account_id = $1
          AND webphone_enabled = true
          AND webphone_webrtc_ext IS NOT NULL AND webphone_webrtc_ext <> ''`,
      [String(accountId)]
    );
    return result.rows
      .map((r) => ({ deskExt: String(r.ext_number).trim(), webrtcExt: String(r.webphone_webrtc_ext).trim() }))
      .filter((p) => p.deskExt && p.webrtcExt);
  }

  static mapRow(row) {
    return {
      id: row.id,
      userId: row.user_id || null,
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      type: row.type || 'user',
      extNumber: row.ext_number,
      name: row.name ?? null,
      outboundCid: row.outbound_cid ?? '',
      tech: row.tech ?? null,
      dial: row.dial ?? null,
      vmEnabled: row.vm_enabled ?? null,
      sipSecret: row.sip_secret ?? null,
      voicemailToEmail: row.voicemail_to_email || null,
      webphoneEnabled: row.webphone_enabled ?? false,
      webphoneWebrtcExt: row.webphone_webrtc_ext || null,
      webphoneStatus: row.webphone_status || null,
      webphoneProvisionedAt: row.webphone_provisioned_at ? row.webphone_provisioned_at.toISOString() : null,
      hasWebphoneSecret: Boolean(row.webphone_sip_secret),
      lastSeenAt: row.last_seen_at ? row.last_seen_at.toISOString() : null,
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
      assignedUser: row.assigned_user || null,
    };
  }
}
