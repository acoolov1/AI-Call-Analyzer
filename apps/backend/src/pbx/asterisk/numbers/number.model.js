import { asteriskQuery, getAsteriskPool } from '../db.js';

/**
 * A tenant's phone numbers (E.164). A number routed to an extension rings it on inbound
 * calls; a 'direct' number routed to an extension is also that extension's caller ID; the
 * single 'main' number is the tenant's default outbound caller ID. An extension has at most
 * one direct number, so routing a direct number to an extension releases the one it had.
 */

export const NUMBER_TYPES = ['main', 'direct', 'fax', 'toll_free'];

function mapNumber(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    number: row.number,
    label: row.label || '',
    siteId: row.site_id || null,
    type: row.type,
    extensionId: row.extension_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT = `
  SELECT id, tenant_id, number, label, site_id, type, extension_id, created_at, updated_at
  FROM numbers
`;

async function inTransaction(work) {
  const client = await getAsteriskPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function releaseDirectNumber(client, extensionId, keepId) {
  await client.query(
    `UPDATE numbers SET extension_id = NULL, updated_at = NOW()
      WHERE type = 'direct' AND extension_id = $1 AND id IS DISTINCT FROM $2`,
    [extensionId, keepId]
  );
}

export class AsteriskNumber {
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE tenant_id = $1 ORDER BY number ASC`, [tenantId]);
    return res.rows.map(mapNumber);
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT} WHERE id = $1`, [id]);
    return res.rows.length ? mapNumber(res.rows[0]) : null;
  }

  static async findByNumber(number) {
    const res = await asteriskQuery(`${SELECT} WHERE number = $1`, [number]);
    return res.rows.length ? mapNumber(res.rows[0]) : null;
  }

  static async findMain(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE tenant_id = $1 AND type = 'main'`, [tenantId]);
    return res.rows.length ? mapNumber(res.rows[0]) : null;
  }

  /** Numbers whose inbound calls ring `extensionId`. */
  static async listRoutedTo(extensionId) {
    const res = await asteriskQuery(`${SELECT} WHERE extension_id = $1 ORDER BY number ASC`, [extensionId]);
    return res.rows.map(mapNumber);
  }

  /**
   * input: { tenantId, number, label, siteId, type, extensionId }
   */
  static async create(input) {
    const id = await inTransaction(async (client) => {
      if (input.type === 'direct' && input.extensionId) {
        await releaseDirectNumber(client, input.extensionId, null);
      }
      const res = await client.query(
        `INSERT INTO numbers (tenant_id, number, label, site_id, type, extension_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [input.tenantId, input.number, input.label, input.siteId, input.type, input.extensionId]
      );
      return res.rows[0].id;
    });
    return AsteriskNumber.getById(id);
  }

  /** Full replace of the editable fields. */
  static async update(id, input) {
    await inTransaction(async (client) => {
      if (input.type === 'direct' && input.extensionId) {
        await releaseDirectNumber(client, input.extensionId, id);
      }
      await client.query(
        `UPDATE numbers
            SET number = $1, label = $2, site_id = $3, type = $4, extension_id = $5, updated_at = NOW()
          WHERE id = $6`,
        [input.number, input.label, input.siteId, input.type, input.extensionId, id]
      );
    });
    return AsteriskNumber.getById(id);
  }

  /** Make `numberId` (a direct number, or null for none) the extension's direct number. */
  static async setDirectNumber(extensionId, numberId) {
    await inTransaction(async (client) => {
      await releaseDirectNumber(client, extensionId, numberId);
      if (numberId) {
        await client.query(
          `UPDATE numbers SET extension_id = $1, updated_at = NOW() WHERE id = $2 AND type = 'direct'`,
          [extensionId, numberId]
        );
      }
    });
  }

  static async remove(id) {
    // Caller ID references are cleared by their ON DELETE SET NULL foreign keys.
    await asteriskQuery(`DELETE FROM numbers WHERE id = $1`, [id]);
  }
}
