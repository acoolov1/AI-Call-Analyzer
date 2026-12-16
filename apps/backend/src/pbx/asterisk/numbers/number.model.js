import { OWNED_PHONE_NUMBER_TYPES, isOwnedPhoneNumberType } from '@wisecall/types/catalog';
import { asteriskQuery, getAsteriskPool } from '../db.js';

/**
 * A tenant's phone numbers (E.164). `destType` says where inbound calls go (a catalog
 * destination type; null = not routed), with `extensionId` set for 'extension' and the
 * voicemail types, and `ringGroupId` for 'ring_group'.
 * An extension owns at most one number — a Direct number, or a Fax number for a fax
 * extension — which is also its caller ID. Each site has at most one 'main' number, the
 * default caller ID for its extensions; 'shared' lines (Sales, Support) route anywhere, as
 * many as needed. Assigning an owned number to an extension releases the one it had.
 */

function mapNumber(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    number: row.number,
    label: row.label || '',
    siteId: row.site_id || null,
    type: row.type,
    destType: row.dest_type || null,
    extensionId: row.extension_id || null,
    ringGroupId: row.ring_group_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT = `
  SELECT id, tenant_id, number, label, site_id, type, dest_type, extension_id, ring_group_id, created_at, updated_at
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

async function releaseOwnedNumber(client, extensionId, keepId) {
  await client.query(
    `UPDATE numbers SET dest_type = NULL, extension_id = NULL, updated_at = NOW()
      WHERE type = ANY($3::text[]) AND extension_id = $1 AND id IS DISTINCT FROM $2`,
    [extensionId, keepId, OWNED_PHONE_NUMBER_TYPES]
  );
}

function ownsExtension(input) {
  return isOwnedPhoneNumberType(input.type) && input.extensionId;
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

  static async findSiteMain(siteId) {
    const res = await asteriskQuery(`${SELECT} WHERE site_id = $1 AND type = 'main'`, [siteId]);
    return res.rows.length ? mapNumber(res.rows[0]) : null;
  }

  /** Numbers whose inbound calls ring `extensionId`. */
  static async listRoutedTo(extensionId) {
    const res = await asteriskQuery(`${SELECT} WHERE extension_id = $1 ORDER BY number ASC`, [extensionId]);
    return res.rows.map(mapNumber);
  }

  /** Numbers whose inbound calls go to the ring group `ringGroupId`. */
  static async listRoutedToRingGroup(ringGroupId) {
    const res = await asteriskQuery(`${SELECT} WHERE ring_group_id = $1 ORDER BY number ASC`, [ringGroupId]);
    return res.rows.map(mapNumber);
  }

  /**
   * input: { tenantId, number, label, siteId, type, destType, extensionId, ringGroupId }
   */
  static async create(input) {
    const id = await inTransaction(async (client) => {
      if (ownsExtension(input)) await releaseOwnedNumber(client, input.extensionId, null);
      const res = await client.query(
        `INSERT INTO numbers (tenant_id, number, label, site_id, type, dest_type, extension_id, ring_group_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [input.tenantId, input.number, input.label, input.siteId, input.type, input.destType, input.extensionId,
          input.ringGroupId]
      );
      return res.rows[0].id;
    });
    return AsteriskNumber.getById(id);
  }

  /** Full replace of the editable fields. */
  static async update(id, input) {
    await inTransaction(async (client) => {
      if (ownsExtension(input)) await releaseOwnedNumber(client, input.extensionId, id);
      await client.query(
        `UPDATE numbers
            SET number = $1, label = $2, site_id = $3, type = $4, dest_type = $5, extension_id = $6,
                ring_group_id = $7, updated_at = NOW()
          WHERE id = $8`,
        [input.number, input.label, input.siteId, input.type, input.destType, input.extensionId, input.ringGroupId, id]
      );
    });
    return AsteriskNumber.getById(id);
  }

  /** Make `numberId` (a Direct or Fax number, or null for none) the extension's own number. */
  static async setOwnedNumber(extensionId, numberId) {
    await inTransaction(async (client) => {
      await releaseOwnedNumber(client, extensionId, numberId);
      if (numberId) {
        await client.query(
          `UPDATE numbers SET dest_type = 'extension', extension_id = $1, updated_at = NOW()
            WHERE id = $2 AND type = ANY($3::text[])`,
          [extensionId, numberId, OWNED_PHONE_NUMBER_TYPES]
        );
      }
    });
  }

  static async remove(id) {
    // Caller ID references are cleared by their ON DELETE SET NULL foreign keys.
    await asteriskQuery(`DELETE FROM numbers WHERE id = $1`, [id]);
  }
}
