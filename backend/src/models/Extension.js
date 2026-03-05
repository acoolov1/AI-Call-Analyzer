import { query } from '../config/database.js';

const DEFAULT_LINE_KEYS = [
  { type: 'line', account: 1 },
  { type: 'line', account: 1 },
  ...Array.from({ length: 14 }, () => ({ type: 'disabled' })),
];

export class Extension {
  static async findProvisionsByUser(userId) {
    const result = await query(
      `SELECT *
       FROM extensions
       WHERE user_id = $1
         AND mac_address IS NOT NULL
       ORDER BY extension_id`,
      [userId]
    );
    return result.rows.map(this.mapRow);
  }

  static async findByUser(userId) {
    const result = await query(
      `SELECT *
       FROM extensions
       WHERE user_id = $1
       ORDER BY extension_id`,
      [userId]
    );
    return result.rows.map(this.mapRow);
  }

  static async findByUserAndExtension(userId, extensionId) {
    const result = await query(
      `SELECT *
       FROM extensions
       WHERE user_id = $1 AND extension_id = $2
       LIMIT 1`,
      [userId, String(extensionId)]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async findByMac(macAddress) {
    const mac = normalizeMac(macAddress);
    if (!mac) return null;
    const result = await query(
      `SELECT *
       FROM extensions
       WHERE mac_address = $1
       LIMIT 1`,
      [mac]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async upsertProvision(userId, data) {
    const extensionId = String(data.extensionId || '').trim();
    const mac = normalizeMac(data.macAddress);
    const lineKeys = sanitizeLineKeys(data.lineKeys);

    const result = await query(
      `INSERT INTO extensions
         (user_id, extension_id,
          mac_address, sip_port, transport_type, line_keys, web_password, device_model,
          created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, NOW(), NOW())
       ON CONFLICT (user_id, extension_id) DO UPDATE SET
         mac_address = EXCLUDED.mac_address,
         sip_port = EXCLUDED.sip_port,
         transport_type = EXCLUDED.transport_type,
         line_keys = EXCLUDED.line_keys,
         web_password = EXCLUDED.web_password,
         device_model = COALESCE(EXCLUDED.device_model, extensions.device_model),
         updated_at = NOW()
       RETURNING *`,
      [
        userId,
        extensionId,
        mac,
        data.sipPort ?? 5060,
        data.transportType ?? 0,
        JSON.stringify(lineKeys),
        data.webPassword || null,
        data.deviceModel || null,
      ]
    );

    return this.mapRow(result.rows[0]);
  }

  static async upsertPbx(userId, data, { seenAt = new Date() } = {}) {
    const extensionId = String(data.extensionId || '').trim();
    const name = data.name !== undefined ? (data.name != null ? String(data.name) : null) : undefined;
    const outboundCid = data.outboundCid !== undefined ? (data.outboundCid != null ? String(data.outboundCid) : null) : undefined;
    const tech = data.tech !== undefined ? (data.tech != null ? String(data.tech) : null) : undefined;
    const dial = data.dial !== undefined ? (data.dial != null ? String(data.dial) : null) : undefined;
    const vmEnabled = data.vmEnabled !== undefined ? (data.vmEnabled != null ? Boolean(data.vmEnabled) : null) : undefined;
    const sipSecret = data.sipSecret !== undefined ? (data.sipSecret != null ? String(data.sipSecret) : null) : undefined;

    const result = await query(
      `INSERT INTO extensions
         (user_id, extension_id,
          name, outbound_cid, tech, dial, vm_enabled, sip_secret,
          last_seen_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())
       ON CONFLICT (user_id, extension_id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, extensions.name),
         outbound_cid = COALESCE(EXCLUDED.outbound_cid, extensions.outbound_cid),
         tech = COALESCE(EXCLUDED.tech, extensions.tech),
         dial = COALESCE(EXCLUDED.dial, extensions.dial),
         vm_enabled = COALESCE(EXCLUDED.vm_enabled, extensions.vm_enabled),
         sip_secret = COALESCE(EXCLUDED.sip_secret, extensions.sip_secret),
         last_seen_at = EXCLUDED.last_seen_at,
         updated_at = NOW()
       RETURNING *`,
      [userId, extensionId, name, outboundCid, tech, dial, vmEnabled, sipSecret, seenAt.toISOString()]
    );

    return this.mapRow(result.rows[0]);
  }

  static async deleteMissingSince(userId, sinceIso) {
    const result = await query(
      `
      DELETE FROM extensions
      WHERE user_id = $1
        AND (last_seen_at IS NULL OR last_seen_at < $2::timestamptz)
      `,
      [userId, String(sinceIso)]
    );
    return result?.rowCount || 0;
  }

  static async deleteByUserAndExtension(userId, extensionId) {
    const result = await query(
      `DELETE FROM extensions WHERE user_id = $1 AND extension_id = $2 RETURNING id`,
      [userId, String(extensionId)]
    );
    return result.rowCount > 0;
  }

  static async clearProvision(userId, extensionId) {
    const result = await query(
      `UPDATE extensions
       SET mac_address = NULL,
           sip_port = NULL,
           transport_type = NULL,
           line_keys = '[]'::jsonb,
           web_password = NULL,
           device_model = NULL,
           updated_at = NOW()
       WHERE user_id = $1 AND extension_id = $2
       RETURNING id`,
      [userId, String(extensionId)]
    );
    return result.rowCount > 0;
  }

  static mapRow(row) {
    let lineKeys = row.line_keys;
    if (!Array.isArray(lineKeys) || lineKeys.length < 1) lineKeys = [];

    if (lineKeys.length < 16) {
      const expanded = [];
      for (let i = 0; i < 16; i++) expanded.push(lineKeys[i] ?? DEFAULT_LINE_KEYS[i] ?? { type: 'disabled' });
      lineKeys = expanded;
    } else {
      lineKeys = lineKeys.slice(0, 16);
    }

    return {
      id: row.id,
      userId: row.user_id,
      extensionId: row.extension_id,

      // PBX cached fields
      name: row.name ?? null,
      outboundCid: row.outbound_cid ?? '',
      tech: row.tech ?? null,
      dial: row.dial ?? null,
      vmEnabled: row.vm_enabled ?? null,
      sipSecret: row.sip_secret ?? null,

      // Provision fields
      macAddress: row.mac_address ?? null,
      sipPort: row.sip_port ?? null,
      transportType: row.transport_type ?? null,
      lineKeys,
      deviceModel: row.device_model ?? null,
      webPassword: row.web_password ?? null,
      hasWebPassword: Boolean(row.web_password),

      lastSeenAt: row.last_seen_at ? row.last_seen_at.toISOString() : null,
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    };
  }
}

function normalizeMac(mac) {
  if (!mac) return '';
  return String(mac).replace(/[^0-9a-fA-F]/g, '').toLowerCase();
}

function sanitizeLineKeys(input) {
  if (!Array.isArray(input) || input.length < 1) return [...DEFAULT_LINE_KEYS];
  const out = input.slice(0, 16).map((k) => {
    const type = String(k?.type || 'disabled');
    if (type === 'line') return { type: 'line', account: Number(k?.account) || 1 };
    if (type === 'blf') {
      return {
        type: 'blf',
        label: String(k?.label || ''),
        value: String(k?.value || ''),
        account: Number(k?.account) || 1,
      };
    }
    return { type: 'disabled' };
  });
  while (out.length < 16) out.push({ type: 'disabled' });
  return out;
}

