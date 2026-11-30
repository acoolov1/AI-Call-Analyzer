import { asteriskQuery, getAsteriskPool } from '../../../config/asterisk-database.js';
import { encryptSecret, decryptSecret, generateStrongPassword } from '../../../utils/crypto.js';

/**
 * Extension (user) + Device (PJSIP endpoint) model for the Asterisk integration.
 *
 * Mirrors FreePBX's user/device split and VitalPBX's multi-device model: rows live in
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

// Allowed per-device transport choices (FreePBX model). Empty => Auto (null in DB).
const TRANSPORT_TOKENS = new Set(['udp', 'tcp', 'tls', 'wss']);

/**
 * Normalize a transport choice to a short token ('udp'|'tcp'|'tls'|'wss') or null (Auto).
 * Accepts either the token ("tcp") or the full object name ("transport-tcp").
 */
function normalizeTransport(value) {
  const t = String(value || '').trim().toLowerCase().replace(/^transport-/, '');
  return TRANSPORT_TOKENS.has(t) ? t : null;
}

// FreePBX default extension codec list (G711 + GSM/G726 + G722 wideband). Matches the
// live FreePBX 17 / Connex boxes, where per-extension allow is empty and endpoints inherit
// exactly these. All five are BUILT-IN Asterisk codecs (no codec_opus / external module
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

/** The "primary" (base) device of an extension: the first non-webphone device. */
function pickPrimaryDevice(devices) {
  if (!devices || !devices.length) return null;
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
    displayName: row.display_name,
    email: row.email,
    outboundCid: row.outbound_cid,
    voicemailEnabled: row.voicemail_enabled,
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
    e.device = pickPrimaryDevice(e.devices);
    e.webphoneEnabled = e.devices.some((d) => isWebphoneUsername(d.sipUsername));
    return e;
  });
}

// Extension columns joined with ALL of its devices (one row per device).
const SELECT_JOINED = `
  SELECT e.id, e.tenant_id, e.extension, e.type, e.assigned_user_id, e.display_name, e.email,
         e.outbound_cid, e.voicemail_enabled, e.voicemail_pin, e.status, e.created_at, e.updated_at,
         d.id AS device_id, d.tech, d.sip_username, d.sip_secret, d.webrtc,
         d.max_contacts, d.codecs, d.transport, d.label, d.ring, d.extra
  FROM extensions e
  LEFT JOIN devices d ON d.extension_id = e.id
`;

// Raw single-device select (aliased so the device mappers can be reused).
const SELECT_DEVICE = `
  SELECT id AS device_id, tech, sip_username, sip_secret, webrtc,
         max_contacts, codecs, transport, label, ring, extra
  FROM devices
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
          (tenant_id, extension, type, assigned_user_id, display_name, email, outbound_cid, voicemail_enabled, voicemail_pin, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id`,
        [
          input.tenantId,
          String(input.extension),
          input.type || 'user',
          input.assignedUserId || null,
          input.displayName || '',
          input.email || null,
          input.outboundCid || null,
          Boolean(input.voicemailEnabled),
          input.voicemailPin || null,
          input.status || 'active',
        ]
      );
      const extensionId = extRes.rows[0].id;

      await client.query(
        `INSERT INTO devices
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
   * Update an extension's editable fields. Only keys present on `input` are changed
   * (partial update), mirroring the FreePBX edit form: type, assigned_user_id, display_name,
   * email, outbound_cid, voicemail_enabled, voicemail_pin, status. The optional
   * `input.transport` updates the PRIMARY (first, non-webphone) device's transport so the
   * single-device edit form stays in parity with FreePBX. Returns the public shape.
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
    if (input.outboundCid !== undefined) put('outbound_cid', input.outboundCid || null);
    if (input.voicemailEnabled !== undefined) put('voicemail_enabled', Boolean(input.voicemailEnabled));
    if (input.voicemailPin !== undefined) put('voicemail_pin', input.voicemailPin || null);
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
          `UPDATE devices SET transport = $1, updated_at = NOW()
             WHERE id = (
               SELECT id FROM devices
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
   * per-user top-left launcher (parity with FreePBX Extension.findWebphoneEnabledByUser).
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
      `INSERT INTO devices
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
    await asteriskQuery(`DELETE FROM devices WHERE id = $1`, [deviceId]);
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
         FROM devices WHERE id = $1`,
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
      `UPDATE devices SET sip_secret = $1, updated_at = NOW() WHERE id = $2`,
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
    const webphoneUsername = `${base.sipUsername}${WEBPHONE_SUFFIX}`;
    const existing = await AsteriskExtension.getDeviceByUsername(ext.tenantId, webphoneUsername, { internal: true });
    if (existing) return existing;

    await AsteriskExtension.addDevice({
      tenantId: ext.tenantId,
      extensionId: ext.id,
      sipUsername: webphoneUsername,
      sipSecret: generateStrongPassword(28),
      webrtc: true,
      transport: 'transport-wss',
      // FreePBX codec model (no opus): the browser offers opus + G711/G722 and negotiates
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
    const webphoneUsername = `${ext.device.sipUsername}${WEBPHONE_SUFFIX}`;
    const res = await asteriskQuery(
      `DELETE FROM devices WHERE extension_id = $1 AND sip_username = $2`,
      [extensionId, webphoneUsername]
    );
    return res.rowCount > 0;
  }

  /** Replace the BASE device's SIP secret (encrypted). Leaves the webphone device alone. */
  static async setSecret(extensionId, plaintextSecret) {
    await asteriskQuery(
      `UPDATE devices SET sip_secret = $1, updated_at = NOW()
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
