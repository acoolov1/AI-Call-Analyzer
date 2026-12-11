import { asteriskQuery, getAsteriskPool } from '../db.js';

/**
 * Outbound route model for the Asterisk integration. One route = a named set of dial
 * patterns (prepend / prefix / match) plus an ordered trunk list (seq = failover priority),
 * scoped per tenant (names unique per tenant). The generator turns each route into a native
 * dialplan context `[<prefix>route-<id>]`; Class of Service decides which extensions may use
 * it via `include =>` (no per-pattern CallerID trick).
 *
 * DB is the source of truth — stored as clean typed rows in the separate wisecall_asterisk DB.
 */

function mapRoute(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    outboundNumberId: row.outbound_number_id || null,
    seq: row.seq,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    patterns: [],
    trunkIds: [],
  };
}

function mapPattern(row) {
  return {
    id: row.id,
    prepend: row.prepend || '',
    prefix: row.prefix || '',
    matchPattern: row.match_pattern,
    seq: row.seq,
  };
}

const SELECT = `
  SELECT id, tenant_id, name, outbound_number_id, seq, created_at, updated_at
  FROM outbound_routes
`;

/** Attach patterns + ordered trunk ids to a set of route rows (keyed by id). */
async function hydrate(routes) {
  if (!routes.length) return routes;
  const ids = routes.map((r) => r.id);
  const byId = new Map(routes.map((r) => [r.id, r]));

  const pats = await asteriskQuery(
    `SELECT id, route_id, prepend, prefix, match_pattern, seq
       FROM outbound_route_patterns WHERE route_id = ANY($1::uuid[]) ORDER BY seq ASC, id ASC`,
    [ids]
  );
  for (const row of pats.rows) {
    const r = byId.get(row.route_id);
    if (r) r.patterns.push(mapPattern(row));
  }

  const trs = await asteriskQuery(
    `SELECT route_id, trunk_id, seq
       FROM outbound_route_trunks WHERE route_id = ANY($1::uuid[]) ORDER BY seq ASC, trunk_id ASC`,
    [ids]
  );
  for (const row of trs.rows) {
    const r = byId.get(row.route_id);
    if (r) r.trunkIds.push(row.trunk_id);
  }
  return routes;
}

export class AsteriskOutboundRoute {
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(`${SELECT} WHERE tenant_id = $1 ORDER BY seq ASC, name ASC`, [tenantId]);
    return hydrate(res.rows.map(mapRoute));
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT} WHERE id = $1`, [id]);
    if (!res.rows.length) return null;
    const [route] = await hydrate([mapRoute(res.rows[0])]);
    return route;
  }

  static async existsInTenant(tenantId, name) {
    const res = await asteriskQuery(
      `SELECT 1 FROM outbound_routes WHERE tenant_id = $1 AND name = $2 LIMIT 1`,
      [tenantId, String(name)]
    );
    return res.rows.length > 0;
  }

  /**
   * Create a route with its patterns + ordered trunks in one transaction.
   * input: { tenantId, name, outboundNumberId, seq, patterns:[{prepend,prefix,matchPattern}], trunkIds:[] }
   */
  static async create(input) {
    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO outbound_routes (tenant_id, name, outbound_number_id, seq)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [input.tenantId, String(input.name).trim(), input.outboundNumberId || null, Number(input.seq) || 0]
      );
      const routeId = ins.rows[0].id;
      await replaceChildren(client, routeId, input);
      await client.query('COMMIT');
      return AsteriskOutboundRoute.getById(routeId);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Full replace of route fields + children (patterns, trunks). */
  static async update(id, input) {
    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const sets = [];
      const values = [];
      const put = (col, val) => { values.push(val); sets.push(`${col} = $${values.length}`); };
      if (input.name !== undefined) put('name', String(input.name).trim());
      if (input.outboundNumberId !== undefined) put('outbound_number_id', input.outboundNumberId || null);
      if (input.seq !== undefined) put('seq', Number(input.seq) || 0);
      if (sets.length) {
        values.push(id);
        await client.query(
          `UPDATE outbound_routes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length}`,
          values
        );
      }
      if (input.patterns !== undefined || input.trunkIds !== undefined) {
        await replaceChildren(client, id, input, { partial: true });
      }
      await client.query('COMMIT');
      return AsteriskOutboundRoute.getById(id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async remove(id) {
    // ON DELETE CASCADE clears patterns, trunks and class_of_service_routes rows.
    await asteriskQuery(`DELETE FROM outbound_routes WHERE id = $1`, [id]);
  }
}

/** Rewrite the patterns + trunk links for a route (used by create and update). */
async function replaceChildren(client, routeId, input, { partial = false } = {}) {
  if (!partial || input.patterns !== undefined) {
    await client.query(`DELETE FROM outbound_route_patterns WHERE route_id = $1`, [routeId]);
    const patterns = Array.isArray(input.patterns) ? input.patterns : [];
    let seq = 0;
    for (const p of patterns) {
      const match = String(p.matchPattern || '').trim();
      if (!match) continue;
      await client.query(
        `INSERT INTO outbound_route_patterns (route_id, prepend, prefix, match_pattern, seq)
         VALUES ($1, $2, $3, $4, $5)`,
        [routeId, String(p.prepend || '').trim(), String(p.prefix || '').trim(), match, seq++]
      );
    }
  }
  if (!partial || input.trunkIds !== undefined) {
    await client.query(`DELETE FROM outbound_route_trunks WHERE route_id = $1`, [routeId]);
    const trunkIds = Array.isArray(input.trunkIds) ? input.trunkIds : [];
    let seq = 0;
    const seen = new Set();
    for (const trunkId of trunkIds) {
      if (!trunkId || seen.has(trunkId)) continue;
      seen.add(trunkId);
      await client.query(
        `INSERT INTO outbound_route_trunks (route_id, trunk_id, seq) VALUES ($1, $2, $3)`,
        [routeId, trunkId, seq++]
      );
    }
  }
}
