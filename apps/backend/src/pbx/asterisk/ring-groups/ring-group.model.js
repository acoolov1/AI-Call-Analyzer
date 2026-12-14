import { asteriskQuery, getAsteriskPool } from '../db.js';

/**
 * Ring groups: a number in the tenant's internal dialplan that rings its member extensions,
 * all at once or one by one (in member order), then sends unanswered calls to a destination
 * (an extension, another ring group, or hangup). A group's number is fixed once created, as
 * inbound routes reach it by number.
 */

function mapRingGroup(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    number: row.number,
    name: row.name,
    siteId: row.site_id || null,
    strategy: row.strategy,
    ringTime: row.ring_time,
    cidPrefix: row.cid_prefix,
    skipBusy: row.skip_busy,
    noAnswerDestType: row.noanswer_dest_type,
    noAnswerExtensionId: row.noanswer_extension_id || null,
    noAnswerRingGroupId: row.noanswer_ring_group_id || null,
    memberIds: row.member_ids,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT = `
  SELECT g.id, g.tenant_id, g.number, g.name, g.site_id, g.strategy, g.ring_time, g.cid_prefix,
         g.skip_busy, g.noanswer_dest_type, g.noanswer_extension_id, g.noanswer_ring_group_id,
         g.created_at, g.updated_at,
         COALESCE(array_agg(m.extension_id ORDER BY m.position) FILTER (WHERE m.extension_id IS NOT NULL), '{}')
           AS member_ids
    FROM ring_groups g
    LEFT JOIN ring_group_members m ON m.ring_group_id = g.id
`;
const GROUP_BY = 'GROUP BY g.id';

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

async function setMembers(client, tenantId, ringGroupId, memberIds) {
  await client.query('DELETE FROM ring_group_members WHERE ring_group_id = $1', [ringGroupId]);
  if (!memberIds.length) return;
  await client.query(
    `INSERT INTO ring_group_members (tenant_id, ring_group_id, extension_id, position)
     SELECT $1, $2, member.id, member.position
       FROM unnest($3::uuid[]) WITH ORDINALITY AS member(id, position)`,
    [tenantId, ringGroupId, memberIds]
  );
}

export class AsteriskRingGroup {
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE g.tenant_id = $1 ${GROUP_BY} ORDER BY g.number ASC`, [tenantId]);
    return res.rows.map(mapRingGroup);
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT} WHERE g.id = $1 ${GROUP_BY}`, [id]);
    return res.rows.length ? mapRingGroup(res.rows[0]) : null;
  }

  static async findByNumber(tenantId, number) {
    const res = await asteriskQuery(`${SELECT} WHERE g.tenant_id = $1 AND g.number = $2 ${GROUP_BY}`, [tenantId, number]);
    return res.rows.length ? mapRingGroup(res.rows[0]) : null;
  }

  /** Groups whose unanswered calls go to `extensionId`. */
  static async listByNoAnswerExtension(extensionId) {
    const res = await asteriskQuery(
      `${SELECT} WHERE g.noanswer_extension_id = $1 ${GROUP_BY} ORDER BY g.number ASC`,
      [extensionId]
    );
    return res.rows.map(mapRingGroup);
  }

  /** Groups whose unanswered calls go to the ring group `ringGroupId`. */
  static async listByNoAnswerRingGroup(ringGroupId) {
    const res = await asteriskQuery(
      `${SELECT} WHERE g.noanswer_ring_group_id = $1 ${GROUP_BY} ORDER BY g.number ASC`,
      [ringGroupId]
    );
    return res.rows.map(mapRingGroup);
  }

  /**
   * input: { tenantId, number, name, siteId, strategy, ringTime, cidPrefix, skipBusy,
   *          noAnswerDestType, noAnswerExtensionId, noAnswerRingGroupId, memberIds }
   */
  static async create(input) {
    const id = await inTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO ring_groups
           (tenant_id, number, name, site_id, strategy, ring_time, cid_prefix, skip_busy,
            noanswer_dest_type, noanswer_extension_id, noanswer_ring_group_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [input.tenantId, input.number, input.name, input.siteId, input.strategy, input.ringTime, input.cidPrefix,
          input.skipBusy, input.noAnswerDestType, input.noAnswerExtensionId, input.noAnswerRingGroupId]
      );
      const ringGroupId = res.rows[0].id;
      await setMembers(client, input.tenantId, ringGroupId, input.memberIds);
      return ringGroupId;
    });
    return AsteriskRingGroup.getById(id);
  }

  /** Full replace of the editable fields (everything but the number) and the members. */
  static async update(id, input) {
    await inTransaction(async (client) => {
      const res = await client.query(
        `UPDATE ring_groups
            SET name = $1, site_id = $2, strategy = $3, ring_time = $4, cid_prefix = $5, skip_busy = $6,
                noanswer_dest_type = $7, noanswer_extension_id = $8, noanswer_ring_group_id = $9,
                updated_at = NOW()
          WHERE id = $10
          RETURNING tenant_id`,
        [input.name, input.siteId, input.strategy, input.ringTime, input.cidPrefix, input.skipBusy,
          input.noAnswerDestType, input.noAnswerExtensionId, input.noAnswerRingGroupId, id]
      );
      await setMembers(client, res.rows[0].tenant_id, id, input.memberIds);
    });
    return AsteriskRingGroup.getById(id);
  }

  static async remove(id) {
    await asteriskQuery('DELETE FROM ring_groups WHERE id = $1', [id]);
  }
}
