import { VOICEMAIL_OPTION_DEFAULTS } from '@wisecall/types/catalog';
import { asteriskQuery, getAsteriskPool } from '../db.js';
import { encryptSecret, decryptSecret, generateStrongPassword } from '../../../utils/crypto.ts';

/**
 * Extension (user) + Device (PJSIP endpoint) model for the Asterisk integration.
 *
 * Uses a user/device split with VitalPBX's multi-device model: rows live in
 * the separate wisecall_asterisk DB, scoped by tenant_id, with extension numbers unique
 * PER TENANT. sip_secret is stored encrypted (aes-256-gcm).
 *
 * VitalPBX multi-device: a single extension (the number people dial) owns one OR MORE
 * devices (PJSIP endpoints) that ring together. A desk phone (UDP/TLS) and a WebRTC
 * browser phone (WSS) are SEPARATE devices under the same extension, because all contacts
 * of one PJSIP endpoint must share a single transport. The dedicated webphone device uses
 * the deterministic sip_username "<base>-wp" (e.g. t1003-500-wp).
 */

// Suffix for the dedicated WebRTC "webphone" device of an extension.
const WEBPHONE_SUFFIX = '-wp';

// Allowed per-device transport choices. Empty => Auto (null in DB).
const TRANSPORT_TOKENS = new Set(['udp', 'tcp', 'tls', 'wss']);

/**
 * Normalize a transport choice to a short token ('udp'|'tcp'|'tls'|'wss') or null (Auto).
 * Accepts either the token ("tcp") or the full object name ("transport-tcp").
 */
function normalizeTransport(value) {
  const t = String(value || '').trim().toLowerCase().replace(/^transport-/, '');
  return TRANSPORT_TOKENS.has(t) ? t : null;
}

// Default extension codec list (G711 + GSM/G726 + G722 wideband). Per-extension allow is
// empty and endpoints inherit exactly these. All five are BUILT-IN Asterisk codecs
// (no codec_opus / external module
// needed), so any extension<->extension call bridges or transcodes cleanly. Browsers
// (WebRTC webphone) offer opus + G711/G722, so they simply negotiate G722 (HD) or ulaw.
const DEFAULT_CODECS = 'ulaw,alaw,gsm,g726,g722';

function looksEncrypted(value) {
  if (typeof value !== 'string' || !value) return false;
  const parts = value.split(':');
  return parts.length === 3 && parts.every((p) => p && /^[A-Za-z0-9+/=_-]+$/.test(p));
}

// ---- Device row mappers (operate on rows aliased with device_id + d.* columns) --------

function mapDevicePublic(row) {
  if (!row || !row.device_id) return null;
  return {
    id: row.device_id,
    tech: row.tech,
    sipUsername: row.sip_username,
    hasSecret: Boolean(row.sip_secret),
    webrtc: row.webrtc,
    maxContacts: row.max_contacts,
    codecs: row.codecs,
    transport: row.transport,
    label: row.label || '',
    ring: row.ring,
    extra: row.extra || {},
  };
}

function mapDeviceInternal(row) {
  if (!row || !row.device_id) return null;
  let secret = row.sip_secret;
  if (secret && looksEncrypted(secret)) {
    try { secret = decryptSecret(secret); } catch { /* keep stored */ }
  }
  return {
    id: row.device_id,
    tech: row.tech,
    sipUsername: row.sip_username,
    sipSecret: secret,
    webrtc: row.webrtc,
    maxContacts: row.max_contacts,
    codecs: row.codecs,
    transport: row.transport,
    label: row.label || '',
    ring: row.ring,
    extra: row.extra || {},
  };
}

function isWebphoneUsername(u) {
  return typeof u === 'string' && u.endsWith(WEBPHONE_SUFFIX);
}

/** Canonical base (primary) sip_username for an extension: "<tag>-<ext>" (e.g. t1003-500). */
function baseSipUsername(tenantIdTag, extension) {
  return `${tenantIdTag}-${extension}`;
}

/**
 * The "primary" (base) device of an extension. Deterministic: prefer the device whose
 * sip_username is exactly the canonical base "<tag>-<ext>". Only when that device is absent
 * do we fall back to the first non-webphone device. This matters because every new device
 * name is minted off the primary — relying on sort order could latch onto an extra device
 * like "t1003-500-1" and then nest children under it ("t1003-500-1-1", "-1-wp").
 */
function pickPrimaryDevice(devices, canonicalBase) {
  if (!devices || !devices.length) return null;
  if (canonicalBase) {
    const exact = devices.find((d) => d.sipUsername === canonicalBase);
    if (exact) return exact;
  }
  return devices.find((d) => !isWebphoneUsername(d.sipUsername)) || devices[0];
}

// ---- Extension + devices assembly -----------------------------------------------------

function extensionFields(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    extension: row.extension,
    type: row.type || 'user',
    assignedUserId: row.assigned_user_id || null,
    tenantIdTag: row.tenant_id_tag || null,
    displayName: row.display_name,
    email: row.email,
    siteId: row.site_id || null,
    outboundNumberId: row.outbound_number_id || null,
    assignedNumberId: row.assigned_number_id || null,
    voicemailEnabled: row.voicemail_enabled,
    voicemailSkipPin: row.voicemail_skip_pin,
    voicemailSayCallerId: row.voicemail_say_cid,
    voicemailEnvelope: row.voicemail_envelope,
    cosId: row.cos_id || null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Group joined extension+device rows (one row per device) into extensions that each
 * carry a `devices[]` array. Also exposes a `device` convenience (the primary/base
 * device) and a derived `webphoneEnabled` flag, so existing callers keep working.
 */
function groupRows(rows, { internal = false } = {}) {
  const deviceOf = internal ? mapDeviceInternal : mapDevicePublic;
  const map = new Map();
  const order = [];
  for (const row of rows) {
    if (!map.has(row.id)) {
      const base = extensionFields(row);
      if (internal) base.voicemailPin = row.voicemail_pin;
      base.devices = [];
      map.set(row.id, base);
      order.push(row.id);
    }
    const dev = deviceOf(row);
    if (dev) map.get(row.id).devices.push(dev);
  }
  return order.map((id) => {
    const e = map.get(id);
    const canonicalBase = e.tenantIdTag ? baseSipUsername(e.tenantIdTag, e.extension) : null;
    e.device = pickPrimaryDevice(e.devices, canonicalBase);
    e.webphoneEnabled = e.devices.some((d) => isWebphoneUsername(d.sipUsername));
    return e;
  });
}

/** voicemail_skip_pin, voicemail_say_cid, voicemail_envelope for an insert: the input's, else the defaults. */
function voicemailOptionValues(input) {
  return [
    input.voicemailSkipPin ?? VOICEMAIL_OPTION_DEFAULTS.voicemailSkipPin,
    input.voicemailSayCallerId ?? VOICEMAIL_OPTION_DEFAULTS.voicemailSayCallerId,
    input.voicemailEnvelope ?? VOICEMAIL_OPTION_DEFAULTS.voicemailEnvelope,
  ];
}

// Extension columns joined with ALL of its devices (one row per device).
// site_id: a user extension is at its assigned user's site in the account; other types store their own.
const SELECT_JOINED = `
  SELECT e.id, e.tenant_id, e.extension, e.type, e.assigned_user_id, e.display_name, e.email,
         CASE WHEN e.type = 'user' THEN m.site_id ELSE e.site_id END AS site_id,
         e.outbound_number_id, e.voicemail_enabled, e.voicemail_pin,
         e.voicemail_skip_pin, e.voicemail_say_cid, e.voicemail_envelope, e.cos_id, e.status, e.created_at, e.updated_at,
         t.tenant_id_tag, own.id AS assigned_number_id,
         d.id AS device_id, d.tech, d.sip_username, d.sip_secret, d.webrtc,
         d.max_contacts, d.codecs, d.transport, d.label, d.ring, d.extra
  FROM extensions e
  LEFT JOIN tenants t ON t.id = e.tenant_id
  LEFT JOIN core.user_account_memberships m ON m.user_id = e.assigned_user_id AND m.account_id = t.account_id
  LEFT JOIN numbers own ON own.extension_id = e.id AND own.type IN ('direct', 'fax')
  LEFT JOIN sip_devices d ON d.extension_id = e.id
`;

// Raw single-device select (aliased so the device mappers can be reused).
const SELECT_DEVICE = `
  SELECT id AS device_id, tech, sip_username, sip_secret, webrtc,
         max_contacts, codecs, transport, label, ring, extra
  FROM sip_devices
`;

export class AsteriskExtension {
  static WEBPHONE_SUFFIX = WEBPHONE_SUFFIX;

  /** List a tenant's extensions (public shape, with devices[]) ordered by number. */
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(
      `${SELECT_JOINED} WHERE e.tenant_id = $1 ORDER BY e.extension ASC, d.sip_username ASC`,
      [tenantId]
    );
    return groupRows(res.rows);
  }

  /** List a tenant's extensions WITH decrypted secrets (for the config generator). */
  static async listByTenantWithSecrets(tenantId) {
    const res = await asteriskQuery(
      `${SELECT_JOINED} WHERE e.tenant_id = $1 ORDER BY e.extension ASC, d.sip_username ASC`,
      [tenantId]
    );
    return groupRows(res.rows, { internal: true });
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT_JOINED} WHERE e.id = $1`, [id]);
    const grouped = groupRows(res.rows);
    return grouped.length ? grouped[0] : null;
  }

  /** Single extension WITH decrypted secrets (for the secret-reveal + webphone flows). */
  static async getByIdInternal(id) {
    const res = await asteriskQuery(`${SELECT_JOINED} WHERE e.id = $1`, [id]);
    const grouped = groupRows(res.rows, { internal: true });
    return grouped.length ? grouped[0] : null;
  }

  static async countByTenant(tenantId) {
    const res = await asteriskQuery(
      `SELECT COUNT(*)::int AS cnt FROM extensions WHERE tenant_id = $1`,
      [tenantId]
    );
    return res.rows[0].cnt;
  }

  static async existsInTenant(tenantId, extension) {
    const res = await asteriskQuery(
      `SELECT 1 FROM extensions WHERE tenant_id = $1 AND extension = $2 LIMIT 1`,
      [tenantId, String(extension)]
    );
    return res.rows.length > 0;
  }

  /** Fetch a single extension (public shape, with devices[]) by tenant + number, or null. */
  static async getByTenantAndExtension(tenantId, extension) {
    const res = await asteriskQuery(
      `${SELECT_JOINED} WHERE e.tenant_id = $1 AND e.extension = $2 ORDER BY d.sip_username ASC`,
      [tenantId, String(extension)]
    );
    const grouped = groupRows(res.rows);
    return grouped.length ? grouped[0] : null;
  }

  /**
   * Create an extension + its base PJSIP device in one transaction. Returns the public
   * shape. `input.sipSecret` is encrypted before storage.
   */
  static async create(input) {
    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const extRes = await client.query(
        `INSERT INTO extensions
          (tenant_id, extension, type, assigned_user_id, display_name, email, site_id, outbound_number_id, voicemail_enabled, voicemail_pin, cos_id, status,
           voicemail_skip_pin, voicemail_say_cid, voicemail_envelope)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id`,
        [
          input.tenantId,
          String(input.extension),
          input.type || 'user',
          input.assignedUserId || null,
          input.displayName || '',
          input.email || null,
          input.siteId || null,
          input.outboundNumberId || null,
          Boolean(input.voicemailEnabled),
          input.voicemailPin || null,
          input.cosId || null,
          input.status || 'active',
          ...voicemailOptionValues(input),
        ]
      );
      const extensionId = extRes.rows[0].id;

      await client.query(
        `INSERT INTO sip_devices
          (tenant_id, extension_id, tech, sip_username, sip_secret, webrtc, max_contacts, codecs, transport, label, ring, extra)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
        [
          input.tenantId,
          extensionId,
          'pjsip',
          input.sipUsername || String(input.extension),
          encryptSecret(input.sipSecret),
          input.webrtc !== undefined ? Boolean(input.webrtc) : true,
          Number(input.maxContacts) || 1,
          input.codecs || DEFAULT_CODECS,
          normalizeTransport(input.transport),
          input.label || 'Primary device',
          true,
          JSON.stringify(input.extra || {}),
        ]
      );
      await client.query('COMMIT');
      return AsteriskExtension.getById(extensionId);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Create MANY extensions (each with its own base PJSIP device) in ONE transaction.
   * Used by the ATA bulk-save path so that up to 24 ports become 24 independent
   * extensions atomically, after which the caller runs a SINGLE applyTenantConfig (one
   * reload) - the Asterisk-recommended batch pattern. Each item mirrors `create` input.
   * Returns the list of created public extension shapes (in input order).
   */
  static async createManyWithPrimaryDevices(items) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return [];
    const pool = getAsteriskPool();
    const client = await pool.connect();
    const createdIds = [];
    try {
      await client.query('BEGIN');
      for (const input of list) {
        const extRes = await client.query(
          `INSERT INTO extensions
            (tenant_id, extension, type, assigned_user_id, display_name, email, site_id, outbound_number_id, voicemail_enabled, voicemail_pin, cos_id, status,
           voicemail_skip_pin, voicemail_say_cid, voicemail_envelope)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           RETURNING id`,
          [
            input.tenantId,
            String(input.extension),
            input.type || 'user',
            input.assignedUserId || null,
            input.displayName || '',
            input.email || null,
            input.siteId || null,
            input.outboundNumberId || null,
            Boolean(input.voicemailEnabled),
            input.voicemailPin || null,
            input.cosId || null,
            input.status || 'active',
            ...voicemailOptionValues(input),
          ]
        );
        const extensionId = extRes.rows[0].id;
        createdIds.push(extensionId);
        await client.query(
          `INSERT INTO sip_devices
            (tenant_id, extension_id, tech, sip_username, sip_secret, webrtc, max_contacts, codecs, transport, label, ring, extra)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
          [
            input.tenantId,
            extensionId,
            'pjsip',
            input.sipUsername || String(input.extension),
            encryptSecret(input.sipSecret),
            input.webrtc !== undefined ? Boolean(input.webrtc) : false,
            Number(input.maxContacts) || 1,
            input.codecs || DEFAULT_CODECS,
            normalizeTransport(input.transport),
            input.label || 'Primary device',
            true,
            JSON.stringify(input.extra || {}),
          ]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    const out = [];
    for (const id of createdIds) out.push(await AsteriskExtension.getById(id));
    return out;
  }

  /**
   * Update an extension's editable fields. Only keys present on `input` are changed
   * (partial update): type, assigned_user_id, display_name,
   * email, site_id, outbound_number_id, voicemail_enabled, voicemail_pin, the voicemail options,
   * status. The optional
   * `input.transport` updates the PRIMARY (first, non-webphone) device's transport so the
   * single-device edit form stays consistent. Returns the public shape.
   */
  static async update(id, input = {}) {
    const sets = [];
    const vals = [];
    let i = 1;
    const put = (col, val) => { sets.push(`${col} = $${i++}`); vals.push(val); };

    if (input.type !== undefined) put('type', input.type);
    if (input.assignedUserId !== undefined) put('assigned_user_id', input.assignedUserId || null);
    if (input.displayName !== undefined) put('display_name', input.displayName || '');
    if (input.email !== undefined) put('email', input.email || null);
    if (input.siteId !== undefined) put('site_id', input.siteId || null);
    if (input.outboundNumberId !== undefined) put('outbound_number_id', input.outboundNumberId || null);
    if (input.voicemailEnabled !== undefined) put('voicemail_enabled', Boolean(input.voicemailEnabled));
    if (input.voicemailPin !== undefined) put('voicemail_pin', input.voicemailPin || null);
    if (input.voicemailSkipPin !== undefined) put('voicemail_skip_pin', input.voicemailSkipPin);
    if (input.voicemailSayCallerId !== undefined) put('voicemail_say_cid', input.voicemailSayCallerId);
    if (input.voicemailEnvelope !== undefined) put('voicemail_envelope', input.voicemailEnvelope);
    if (input.cosId !== undefined) put('cos_id', input.cosId || null);
    if (input.status !== undefined) put('status', input.status);

    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (sets.length) {
        sets.push('updated_at = NOW()');
        vals.push(id);
        await client.query(
          `UPDATE extensions SET ${sets.join(', ')} WHERE id = $${i}`,
          vals
        );
      }
      if (input.transport !== undefined) {
        // Primary device = earliest-created non-webphone device under this extension.
        await client.query(
          `UPDATE sip_devices SET transport = $1, updated_at = NOW()
             WHERE id = (
               SELECT id FROM sip_devices
                WHERE extension_id = $2 AND sip_username NOT LIKE $3
                ORDER BY created_at ASC LIMIT 1
             )`,
          [normalizeTransport(input.transport), id, `%${WEBPHONE_SUFFIX}`]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return AsteriskExtension.getById(id);
  }

  /**
   * Find the webphone-enabled extension ASSIGNED to a given app user in a tenant, for the
   * per-user top-left launcher.
   * Returns the extension (public shape, with devices[]) or null. Only 'user'-type
   * extensions carry an assigned user, and we only return it when a "<base>-wp" device exists.
   */
  static async findWebphoneEnabledByAssignedUser(tenantId, assignedUserId) {
    if (!assignedUserId) return null;
    const res = await asteriskQuery(
      `${SELECT_JOINED}
         WHERE e.tenant_id = $1 AND e.assigned_user_id = $2
         ORDER BY e.extension ASC, d.sip_username ASC`,
      [tenantId, assignedUserId]
    );
    const grouped = groupRows(res.rows);
    const owned = grouped.find((ext) =>
      (ext.devices || []).some((d) => d.sipUsername && d.sipUsername.endsWith(WEBPHONE_SUFFIX))
    );
    return owned || null;
  }

  /** Add a device to an existing extension. Returns the new device id. */
  static async addDevice(input) {
    const res = await asteriskQuery(
      `INSERT INTO sip_devices
        (tenant_id, extension_id, tech, sip_username, sip_secret, webrtc, max_contacts, codecs, transport, label, ring, extra)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
       RETURNING id`,
      [
        input.tenantId,
        input.extensionId,
        input.tech || 'pjsip',
        input.sipUsername,
        encryptSecret(input.sipSecret),
        input.webrtc !== undefined ? Boolean(input.webrtc) : true,
        Number(input.maxContacts) || 1,
        input.codecs || DEFAULT_CODECS,
        normalizeTransport(input.transport),
        input.label || '',
        input.ring !== undefined ? Boolean(input.ring) : true,
        JSON.stringify(input.extra || {}),
      ]
    );
    return res.rows[0].id;
  }

  static async removeDevice(deviceId) {
    await asteriskQuery(`DELETE FROM sip_devices WHERE id = $1`, [deviceId]);
  }

  /** Fetch one device by (tenant, sip_username). `internal` includes the decrypted secret. */
  static async getDeviceByUsername(tenantId, sipUsername, { internal = false } = {}) {
    const res = await asteriskQuery(
      `${SELECT_DEVICE} WHERE tenant_id = $1 AND sip_username = $2 LIMIT 1`,
      [tenantId, sipUsername]
    );
    if (!res.rows.length) return null;
    return internal ? mapDeviceInternal(res.rows[0]) : mapDevicePublic(res.rows[0]);
  }

  /** Transport of each named device (null = Auto), keyed by sip_username. Missing devices are left out. */
  static async transportsByUsernames(tenantId, sipUsernames) {
    const res = await asteriskQuery(
      `SELECT sip_username, transport FROM sip_devices WHERE tenant_id = $1 AND sip_username = ANY($2::text[])`,
      [tenantId, sipUsernames]
    );
    return new Map(res.rows.map((r) => [r.sip_username, r.transport]));
  }

  /** Set the transport of the named devices (empty = Auto). Returns how many changed. */
  static async setTransportByUsernames(tenantId, sipUsernames, transport) {
    const res = await asteriskQuery(
      `UPDATE sip_devices SET transport = $3, updated_at = NOW()
        WHERE tenant_id = $1 AND sip_username = ANY($2::text[]) AND transport IS DISTINCT FROM $3`,
      [tenantId, sipUsernames, normalizeTransport(transport)]
    );
    return res.rowCount;
  }

  /** Fetch one device by id WITH decrypted secret (for building webphone credentials). */
  static async getDeviceWithSecret(deviceId) {
    const res = await asteriskQuery(`${SELECT_DEVICE} WHERE id = $1`, [deviceId]);
    return res.rows.length ? mapDeviceInternal(res.rows[0]) : null;
  }

  /**
   * Fetch one device by id, including its tenant_id + extension_id (for ownership checks).
   * `internal` includes the decrypted secret. Returns null when the device does not exist.
   */
  static async getDeviceById(deviceId, { internal = false } = {}) {
    const res = await asteriskQuery(
      `SELECT id AS device_id, tenant_id, extension_id, tech, sip_username, sip_secret,
              webrtc, max_contacts, codecs, transport, label, ring, extra
         FROM sip_devices WHERE id = $1`,
      [deviceId]
    );
    if (!res.rows.length) return null;
    const row = res.rows[0];
    const dev = internal ? mapDeviceInternal(row) : mapDevicePublic(row);
    return dev ? { ...dev, tenantId: row.tenant_id, extensionId: row.extension_id } : null;
  }

  /** Replace a single device's SIP secret (encrypted) by device id. */
  static async setDeviceSecret(deviceId, plaintextSecret) {
    await asteriskQuery(
      `UPDATE sip_devices SET sip_secret = $1, updated_at = NOW() WHERE id = $2`,
      [encryptSecret(plaintextSecret), deviceId]
    );
    return plaintextSecret;
  }

  /**
   * Idempotently ensure an extension has its dedicated WebRTC "webphone" device
   * (sip_username = "<base>-wp", webrtc=yes, WSS transport). Returns the device WITH its
   * decrypted secret so callers can build dialer credentials. VitalPBX "WebRTC Client".
   */
  static async ensureWebphoneDevice(extensionId) {
    const ext = await AsteriskExtension.getByIdInternal(extensionId);
    if (!ext) return null;
    const base = ext.device;
    if (!base) {
      const err = new Error('Extension has no base device to derive a webphone from.');
      err.code = 'NO_BASE_DEVICE';
      throw err;
    }
    // Always derive the webphone name from the canonical base "<tag>-<ext>", never from the
    // picked primary device, so it can't nest (e.g. "t1003-500-1-wp").
    const webphoneUsername = `${baseSipUsername(ext.tenantIdTag, ext.extension)}${WEBPHONE_SUFFIX}`;
    const existing = await AsteriskExtension.getDeviceByUsername(ext.tenantId, webphoneUsername, { internal: true });
    if (existing) return existing;

    await AsteriskExtension.addDevice({
      tenantId: ext.tenantId,
      extensionId: ext.id,
      sipUsername: webphoneUsername,
      sipSecret: generateStrongPassword(28),
      webrtc: true,
      transport: 'transport-wss',
      // Default codec model (no opus): the browser offers opus + G711/G722 and negotiates
      // G722 (HD) or ulaw against our DEFAULT_CODECS. All are built-in codecs, so no
      // codec_opus is required and mixed webphone<->desk calls transcode cleanly. Inherits
      // the base device's codecs when set.
      codecs: base.codecs || DEFAULT_CODECS,
      maxContacts: 1,
      label: 'Webphone',
      ring: true,
    });
    return AsteriskExtension.getDeviceByUsername(ext.tenantId, webphoneUsername, { internal: true });
  }

  /** Remove an extension's dedicated webphone device (if any). Returns true if removed. */
  static async removeWebphoneDevice(extensionId) {
    const ext = await AsteriskExtension.getById(extensionId);
    if (!ext || !ext.device) return false;
    // Delete ANY "-wp" device under this extension, not one exact constructed name. An
    // extension has at most one webphone, and "enabled" is detected the same way
    // (sip_username ending in "-wp"), so remove stays symmetric with detection and also
    // tears down legacy nested names (e.g. "t1003-500-1-wp") that predate canonical naming.
    const res = await asteriskQuery(
      `DELETE FROM sip_devices WHERE extension_id = $1 AND sip_username LIKE $2`,
      [extensionId, `%${WEBPHONE_SUFFIX}`]
    );
    return res.rowCount > 0;
  }

  /** Replace the BASE device's SIP secret (encrypted). Leaves the webphone device alone. */
  static async setSecret(extensionId, plaintextSecret) {
    await asteriskQuery(
      `UPDATE sip_devices SET sip_secret = $1, updated_at = NOW()
         WHERE extension_id = $2 AND sip_username NOT LIKE $3`,
      [encryptSecret(plaintextSecret), extensionId, `%${WEBPHONE_SUFFIX}`]
    );
    return plaintextSecret;
  }

  static async remove(id) {
    // Devices cascade via FK ON DELETE CASCADE.
    await asteriskQuery(`DELETE FROM extensions WHERE id = $1`, [id]);
  }
}
