import { query } from '../../config/database.ts';

export class DeviceExtension {
  static async listByDevice(accountId, deviceId) {
    const result = await query(
      `SELECT de.device_id, de.ext_number, de.account_index, de.extension_id,
              de.asterisk_device_username,
              (SELECT e.display_name
                 FROM asterisk.extensions e
                 JOIN asterisk.tenants t ON t.id = e.tenant_id
                WHERE t.account_id = de.account_id
                  AND e.extension = de.ext_number
                LIMIT 1) AS ext_name,
              de.created_at, de.updated_at
       FROM device_extensions de
       WHERE de.account_id = $1 AND de.device_id = $2
       ORDER BY de.account_index ASC`,
      [accountId, String(deviceId)]
    );
    return result.rows.map((r) => ({
      deviceId: r.device_id,
      extNumber: r.ext_number,
      extensionId: r.extension_id || null,
      accountIndex: r.account_index,
      asteriskDeviceUsername: r.asterisk_device_username || null,
      extName: r.ext_name ?? null,
      createdAt: r.created_at ? r.created_at.toISOString() : null,
      updatedAt: r.updated_at ? r.updated_at.toISOString() : null,
    }));
  }

  static async listDeviceSummariesByAccount(accountId) {
    const result = await query(
      `SELECT de.ext_number,
              de.account_index,
              d.id AS device_id,
              d.mac,
              d.model,
              d.type,
              d.make,
              d.label
       FROM device_extensions de
       JOIN asterisk.hardware_devices d ON d.id = de.device_id
       WHERE de.account_id = $1
       ORDER BY de.ext_number ASC, d.created_at DESC, d.mac ASC`,
      [accountId]
    );

    const map = new Map();
    for (const r of result.rows) {
      const ext = String(r.ext_number);
      if (!map.has(ext)) map.set(ext, []);
      map.get(ext).push({
        deviceId: r.device_id,
        mac: r.mac,
        model: r.model ?? '',
        type: r.type || 'phone',
        make: r.make ?? '',
        label: r.label ?? '',
        position: Number(r.account_index) || null,
      });
    }

    // ATA devices: extract ext_numbers from ata_ports JSONB
    const ataResult = await query(
      `SELECT d.id AS device_id, d.mac, d.model, d.type, d.make, d.label, d.ata_ports
       FROM asterisk.hardware_devices d
       WHERE d.account_id = $1 AND d.type = 'ata' AND d.ata_ports IS NOT NULL`,
      [accountId]
    );
    for (const r of ataResult.rows) {
      const ports = Array.isArray(r.ata_ports) ? r.ata_ports : [];
      for (const p of ports) {
        const ext = String(p?.ext_number || '').trim();
        if (!ext) continue;
        if (!map.has(ext)) map.set(ext, []);
        const existing = map.get(ext);
        if (existing.some((d) => d.deviceId === r.device_id)) continue;
        existing.push({
          deviceId: r.device_id,
          mac: r.mac,
          model: r.model ?? '',
          type: r.type || 'ata',
          make: r.make ?? '',
          label: r.label ?? '',
          position: Number(p?.port) || null,
        });
      }
    }

    return map;
  }

  static async listAssignedExtensionsByAccount(accountId) {
    const result = await query(
      `SELECT de.device_id,
              de.ext_number,
              de.account_index,
              de.asterisk_device_username,
              (SELECT e.display_name
                 FROM asterisk.extensions e
                 JOIN asterisk.tenants t ON t.id = e.tenant_id
                WHERE t.account_id = de.account_id
                  AND e.extension = de.ext_number
                LIMIT 1) AS ext_name
       FROM device_extensions de
       WHERE de.account_id = $1
       ORDER BY de.device_id ASC, de.account_index ASC`,
      [accountId]
    );

    const map = new Map();
    for (const r of result.rows) {
      const deviceId = String(r.device_id);
      if (!map.has(deviceId)) map.set(deviceId, []);
      map.get(deviceId).push({
        extNumber: String(r.ext_number),
        accountIndex: Number(r.account_index) || 1,
        asteriskDeviceUsername: r.asterisk_device_username || null,
        extName: r.ext_name ?? null,
      });
    }
    return map;
  }

  static async replaceAssignmentsForDevice(accountId, deviceId, assignments) {
    const list = Array.isArray(assignments) ? assignments : [];
    const normalized = list
      .map((a) => ({
        extNumber: String(a.extNumber || '').trim(),
        accountIndex: Number(a.accountIndex) || 1,
        // Optional soft link to an Asterisk PJSIP device (sip_username).
        asteriskDeviceUsername: a.asteriskDeviceUsername != null && String(a.asteriskDeviceUsername).trim()
          ? String(a.asteriskDeviceUsername).trim()
          : null,
      }))
      .filter((a) => a.extNumber && /^\d+$/.test(a.extNumber))
      .sort((a, b) => a.accountIndex - b.accountIndex);

    await query('BEGIN');
    try {
      await query(`DELETE FROM device_extensions WHERE account_id = $1 AND device_id = $2`, [accountId, String(deviceId)]);
      for (const a of normalized) {
        // Resolve extension_id from the account's Asterisk extension
        const extResult = await query(
          `SELECT e.id
             FROM asterisk.extensions e
             JOIN asterisk.tenants t ON t.id = e.tenant_id
            WHERE t.account_id = $1 AND e.extension = $2
            LIMIT 1`,
          [accountId, a.extNumber]
        );
        const extensionId = extResult.rows.length ? extResult.rows[0].id : null;

        await query(
          `INSERT INTO device_extensions (device_id, account_id, ext_number, account_index, extension_id, asterisk_device_username, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
          [String(deviceId), accountId, a.extNumber, a.accountIndex, extensionId, a.asteriskDeviceUsername]
        );
      }
      await query('COMMIT');
    } catch (err) {
      await query('ROLLBACK');
      throw err;
    }
  }

  static async replaceDevicesForExtension(accountId, extNumber, deviceIds) {
    const ext = String(extNumber || '').trim();
    const ids = Array.isArray(deviceIds) ? deviceIds.map((x) => String(x)).filter(Boolean) : [];

    // Resolve extension_id from the account's Asterisk extension
    const extResult = await query(
      `SELECT e.id
         FROM asterisk.extensions e
         JOIN asterisk.tenants t ON t.id = e.tenant_id
        WHERE t.account_id = $1 AND e.extension = $2
        LIMIT 1`,
      [accountId, ext]
    );
    const extensionId = extResult.rows.length ? extResult.rows[0].id : null;

    await query('BEGIN');
    try {
      const current = await query(
        `SELECT device_id FROM device_extensions WHERE account_id = $1 AND ext_number = $2`,
        [accountId, ext]
      );
      const currentSet = new Set(current.rows.map((r) => String(r.device_id)));
      const desiredSet = new Set(ids);

      for (const deviceId of currentSet) {
        if (!desiredSet.has(deviceId)) {
          await query(
            `DELETE FROM device_extensions WHERE account_id = $1 AND ext_number = $2 AND device_id = $3`,
            [accountId, ext, deviceId]
          );
        }
      }

      for (const deviceId of desiredSet) {
        if (currentSet.has(deviceId)) continue;
        const next = await query(
          `SELECT COALESCE(MAX(account_index), 0)::int AS max_idx
           FROM device_extensions
           WHERE account_id = $1 AND device_id = $2`,
          [accountId, deviceId]
        );
        const maxIdx = Number(next.rows?.[0]?.max_idx || 0);
        await query(
          `INSERT INTO device_extensions (device_id, account_id, ext_number, account_index, extension_id, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
           ON CONFLICT (device_id, ext_number) DO NOTHING`,
          [deviceId, accountId, ext, maxIdx + 1, extensionId]
        );
      }

      await query('COMMIT');
    } catch (err) {
      await query('ROLLBACK');
      throw err;
    }
  }
}
