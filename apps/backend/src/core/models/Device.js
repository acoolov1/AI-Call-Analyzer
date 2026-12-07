import { query } from '../../config/database.ts';

export class Device {
  static mapRow(row) {
    let ataPorts = null;
    if (row.ata_ports) {
      try {
        ataPorts = typeof row.ata_ports === 'string' ? JSON.parse(row.ata_ports) : row.ata_ports;
      } catch { ataPorts = null; }
    }
    return {
      id: row.id,
      userId: row.user_id || null,
      accountId: row.account_id || null,
      siteId: row.site_id || null,
      type: row.type || 'phone',
      make: row.make ?? null,
      label: row.label ?? null,
      mac: row.mac,
      model: row.model ?? null,
      webLogin: row.web_login ?? null,
      sipDomain: row.sip_domain ?? null,
      sipPort: row.sip_port ?? null,
      transportType: row.transport_type ?? null,
      lineKeys: Array.isArray(row.line_keys) ? row.line_keys : [],
      webPassword: row.web_password ?? null,
      ataPorts: Array.isArray(ataPorts) ? ataPorts : null,
      autoDialPorts: row.auto_dial_ports ?? null,
      createdAt: row.created_at ? row.created_at.toISOString() : null,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    };
  }

  // ── Account-scoped queries (primary interface) ──

  static async findByIdForAccount(accountId, deviceId) {
    const result = await query(
      `SELECT * FROM asterisk.hardware_devices WHERE account_id = $1 AND id = $2 LIMIT 1`,
      [accountId, String(deviceId)]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async listByAccount(accountId) {
    const result = await query(
      `SELECT * FROM asterisk.hardware_devices
       WHERE account_id = $1
       ORDER BY (CASE WHEN type = 'phone' THEN 0 ELSE 1 END), label ASC NULLS LAST, created_at DESC`,
      [accountId]
    );
    return result.rows.map(this.mapRow);
  }

  static async listBySite(siteId) {
    const result = await query(
      `SELECT * FROM asterisk.hardware_devices
       WHERE site_id = $1
       ORDER BY (CASE WHEN type = 'phone' THEN 0 ELSE 1 END), label ASC NULLS LAST, created_at DESC`,
      [siteId]
    );
    return result.rows.map(this.mapRow);
  }

  static async createForAccount(accountId, siteId, data, { userId = null } = {}) {
    const type = data.type === 'ata' ? 'ata' : 'phone';
    const make = data.make != null ? String(data.make) : null;
    const label = data.label != null && String(data.label).trim().length ? String(data.label).trim() : null;
    const mac = normalizeMac(data.mac);
    const model = data.model != null ? String(data.model) : null;
    const webLogin = data.webLogin != null && String(data.webLogin).length ? String(data.webLogin) : null;
    const sipDomain = data.sipDomain != null && String(data.sipDomain).trim().length ? String(data.sipDomain).trim() : null;
    const sipPort = data.sipPort != null ? Number(data.sipPort) : null;
    const transportType = data.transportType != null ? Number(data.transportType) : null;
    const webPassword = data.webPassword != null && String(data.webPassword).length ? String(data.webPassword) : null;
    const lineKeys = Array.isArray(data.lineKeys) ? data.lineKeys : [];
    const ataPorts = type === 'ata' && Array.isArray(data.ataPorts) ? data.ataPorts : null;
    const autoDialPorts = data.autoDialPorts != null ? String(data.autoDialPorts) : null;

    const result = await query(
      `INSERT INTO asterisk.hardware_devices (
         user_id, account_id, site_id, type, make, label, mac, model, web_login, sip_domain, sip_port, transport_type, web_password, line_keys, ata_ports, auto_dial_ports, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, NOW(), NOW())
       RETURNING *`,
      [
        userId,
        accountId,
        siteId,
        type, make, label, mac, model, webLogin, sipDomain, sipPort, transportType, webPassword,
        JSON.stringify(lineKeys),
        ataPorts ? JSON.stringify(ataPorts) : null,
        autoDialPorts,
      ]
    );
    return this.mapRow(result.rows[0]);
  }

  static async updateForAccount(accountId, deviceId, patch) {
    const allowed = ['siteId', 'type', 'make', 'label', 'model', 'mac', 'webLogin', 'sipDomain', 'sipPort', 'transportType', 'webPassword', 'lineKeys', 'ataPorts', 'autoDialPorts'];
    const sets = [];
    const values = [];
    let idx = 1;

    for (const key of allowed) {
      if (patch[key] === undefined) continue;
      if (key === 'siteId') { sets.push(`site_id = $${idx++}`); values.push(String(patch.siteId)); continue; }
      if (key === 'type') { sets.push(`type = $${idx++}`); values.push(patch.type === 'ata' ? 'ata' : 'phone'); continue; }
      if (key === 'make') { sets.push(`make = $${idx++}`); values.push(patch.make != null ? String(patch.make) : null); continue; }
      if (key === 'label') { sets.push(`label = $${idx++}`); values.push(patch.label != null && String(patch.label).trim().length ? String(patch.label).trim() : null); continue; }
      if (key === 'mac') { sets.push(`mac = $${idx++}`); values.push(normalizeMac(patch.mac)); continue; }
      if (key === 'webLogin') { sets.push(`web_login = $${idx++}`); values.push(patch.webLogin != null && String(patch.webLogin).length ? String(patch.webLogin) : null); continue; }
      if (key === 'sipDomain') { sets.push(`sip_domain = $${idx++}`); values.push(patch.sipDomain != null && String(patch.sipDomain).trim().length ? String(patch.sipDomain).trim() : null); continue; }
      if (key === 'sipPort') { sets.push(`sip_port = $${idx++}`); values.push(patch.sipPort != null ? Number(patch.sipPort) : null); continue; }
      if (key === 'transportType') { sets.push(`transport_type = $${idx++}`); values.push(patch.transportType != null ? Number(patch.transportType) : null); continue; }
      if (key === 'webPassword') { sets.push(`web_password = $${idx++}`); values.push(patch.webPassword ? String(patch.webPassword) : null); continue; }
      if (key === 'lineKeys') { sets.push(`line_keys = $${idx++}::jsonb`); values.push(JSON.stringify(Array.isArray(patch.lineKeys) ? patch.lineKeys : [])); continue; }
      if (key === 'ataPorts') { sets.push(`ata_ports = $${idx++}::jsonb`); values.push(Array.isArray(patch.ataPorts) ? JSON.stringify(patch.ataPorts) : null); continue; }
      if (key === 'autoDialPorts') { sets.push(`auto_dial_ports = $${idx++}`); values.push(patch.autoDialPorts != null ? String(patch.autoDialPorts) : null); continue; }
      sets.push(`model = $${idx++}`);
      values.push(patch.model != null ? String(patch.model) : null);
    }

    if (!sets.length) {
      return await this.findByIdForAccount(accountId, deviceId);
    }

    sets.push(`updated_at = NOW()`);
    values.push(accountId, String(deviceId));

    const result = await query(
      `UPDATE asterisk.hardware_devices
       SET ${sets.join(', ')}
       WHERE account_id = $${idx++} AND id = $${idx++}
       RETURNING *`,
      values
    );

    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async deleteForAccount(accountId, deviceId) {
    const result = await query(
      `DELETE FROM asterisk.hardware_devices WHERE account_id = $1 AND id = $2 RETURNING id`,
      [accountId, String(deviceId)]
    );
    return result.rowCount > 0;
  }

  // ── User-scoped (backward compat, used during transition) ──

  static async findById(userId, deviceId) {
    const result = await query(
      `SELECT * FROM asterisk.hardware_devices WHERE user_id = $1 AND id = $2 LIMIT 1`,
      [userId, String(deviceId)]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async findByMac(mac) {
    const cleaned = normalizeMac(mac);
    if (!cleaned) return null;
    const result = await query(
      `SELECT * FROM asterisk.hardware_devices WHERE mac = $1 LIMIT 1`,
      [cleaned]
    );
    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async listByUser(userId) {
    const result = await query(
      `SELECT * FROM asterisk.hardware_devices
       WHERE user_id = $1
       ORDER BY (CASE WHEN type = 'phone' THEN 0 ELSE 1 END), label ASC NULLS LAST, created_at DESC`,
      [userId]
    );
    return result.rows.map(this.mapRow);
  }

  static async create(userId, data) {
    const type = data.type === 'ata' ? 'ata' : 'phone';
    const make = data.make != null ? String(data.make) : null;
    const label = data.label != null && String(data.label).trim().length ? String(data.label).trim() : null;
    const mac = normalizeMac(data.mac);
    const model = data.model != null ? String(data.model) : null;
    const webLogin = data.webLogin != null && String(data.webLogin).length ? String(data.webLogin) : null;
    const sipDomain = data.sipDomain != null && String(data.sipDomain).trim().length ? String(data.sipDomain).trim() : null;
    const sipPort = data.sipPort != null ? Number(data.sipPort) : null;
    const transportType = data.transportType != null ? Number(data.transportType) : null;
    const webPassword = data.webPassword != null && String(data.webPassword).length ? String(data.webPassword) : null;
    const lineKeys = Array.isArray(data.lineKeys) ? data.lineKeys : [];
    const ataPorts = type === 'ata' && Array.isArray(data.ataPorts) ? data.ataPorts : null;
    const autoDialPorts = data.autoDialPorts != null ? String(data.autoDialPorts) : null;

    const result = await query(
      `INSERT INTO asterisk.hardware_devices (
         user_id, account_id, site_id, type, make, label, mac, model, web_login, sip_domain, sip_port, transport_type, web_password, line_keys, ata_ports, auto_dial_ports, created_at, updated_at
       )
       VALUES (
         $1, (SELECT account_id FROM users WHERE id = $1), (SELECT site_id FROM users WHERE id = $1),
         $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,NOW(),NOW()
       )
       RETURNING *`,
      [
        userId, type, make, label, mac, model, webLogin, sipDomain, sipPort, transportType, webPassword,
        JSON.stringify(lineKeys),
        ataPorts ? JSON.stringify(ataPorts) : null,
        autoDialPorts,
      ]
    );
    return this.mapRow(result.rows[0]);
  }

  static async update(userId, deviceId, patch) {
    const allowed = ['type', 'make', 'label', 'model', 'mac', 'webLogin', 'sipDomain', 'sipPort', 'transportType', 'webPassword', 'lineKeys', 'ataPorts', 'autoDialPorts'];
    const sets = [];
    const values = [];
    let idx = 1;

    for (const key of allowed) {
      if (patch[key] === undefined) continue;
      if (key === 'type') { sets.push(`type = $${idx++}`); values.push(patch.type === 'ata' ? 'ata' : 'phone'); continue; }
      if (key === 'make') { sets.push(`make = $${idx++}`); values.push(patch.make != null ? String(patch.make) : null); continue; }
      if (key === 'label') { sets.push(`label = $${idx++}`); values.push(patch.label != null && String(patch.label).trim().length ? String(patch.label).trim() : null); continue; }
      if (key === 'mac') { sets.push(`mac = $${idx++}`); values.push(normalizeMac(patch.mac)); continue; }
      if (key === 'webLogin') { sets.push(`web_login = $${idx++}`); values.push(patch.webLogin != null && String(patch.webLogin).length ? String(patch.webLogin) : null); continue; }
      if (key === 'sipDomain') { sets.push(`sip_domain = $${idx++}`); values.push(patch.sipDomain != null && String(patch.sipDomain).trim().length ? String(patch.sipDomain).trim() : null); continue; }
      if (key === 'sipPort') { sets.push(`sip_port = $${idx++}`); values.push(patch.sipPort != null ? Number(patch.sipPort) : null); continue; }
      if (key === 'transportType') { sets.push(`transport_type = $${idx++}`); values.push(patch.transportType != null ? Number(patch.transportType) : null); continue; }
      if (key === 'webPassword') { sets.push(`web_password = $${idx++}`); values.push(patch.webPassword ? String(patch.webPassword) : null); continue; }
      if (key === 'lineKeys') { sets.push(`line_keys = $${idx++}::jsonb`); values.push(JSON.stringify(Array.isArray(patch.lineKeys) ? patch.lineKeys : [])); continue; }
      if (key === 'ataPorts') { sets.push(`ata_ports = $${idx++}::jsonb`); values.push(Array.isArray(patch.ataPorts) ? JSON.stringify(patch.ataPorts) : null); continue; }
      if (key === 'autoDialPorts') { sets.push(`auto_dial_ports = $${idx++}`); values.push(patch.autoDialPorts != null ? String(patch.autoDialPorts) : null); continue; }
      sets.push(`model = $${idx++}`);
      values.push(patch.model != null ? String(patch.model) : null);
    }

    if (!sets.length) {
      const current = await this.findById(userId, deviceId);
      return current;
    }

    sets.push(`updated_at = NOW()`);
    values.push(userId, String(deviceId));

    const result = await query(
      `UPDATE asterisk.hardware_devices
       SET ${sets.join(', ')}
       WHERE user_id = $${idx++} AND id = $${idx++}
       RETURNING *`,
      values
    );

    return result.rows.length ? this.mapRow(result.rows[0]) : null;
  }

  static async delete(userId, deviceId) {
    const result = await query(
      `DELETE FROM asterisk.hardware_devices WHERE user_id = $1 AND id = $2 RETURNING id`,
      [userId, String(deviceId)]
    );
    return result.rowCount > 0;
  }
}

export function normalizeMac(mac) {
  if (!mac) return '';
  return String(mac).replace(/[^0-9a-fA-F]/g, '').toLowerCase();
}
