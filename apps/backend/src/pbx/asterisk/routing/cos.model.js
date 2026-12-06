import { asteriskQuery, getAsteriskPool } from '../db.js';

/**
 * Class of Service model for the Asterisk integration (VitalPBX-style outbound permissions).
 * A class = a dialplan context `[<prefix>cos-<slug>]` that `include`s the base internal
 * context plus the outbound routes the class allows. Each extension points at one class;
 * the default class allows ALL of the tenant's routes (its membership table is ignored).
 *
 * DB is the source of truth — clean typed rows in the separate wisecall_asterisk DB,
 * scoped per tenant (slugs unique per tenant).
 */

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'class';
}

function mapCos(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    slug: row.slug,
    isDefault: row.is_default,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    routeIds: [],
  };
}

const SELECT = `
  SELECT id, tenant_id, name, slug, is_default, created_at, updated_at
  FROM classes_of_service
`;

/** Attach ordered allowed-route ids to a set of class rows (default classes stay empty here). */
async function hydrate(classes) {
  if (!classes.length) return classes;
  const ids = classes.map((c) => c.id);
  const byId = new Map(classes.map((c) => [c.id, c]));
  const res = await asteriskQuery(
    `SELECT cos_id, route_id, seq FROM class_of_service_routes
      WHERE cos_id = ANY($1::uuid[]) ORDER BY seq ASC, route_id ASC`,
    [ids]
  );
  for (const row of res.rows) {
    const c = byId.get(row.cos_id);
    if (c) c.routeIds.push(row.route_id);
  }
  return classes;
}

/** Produce a slug unique within the tenant, deriving from `name` (skips `excludeId`). */
async function uniqueSlug(tenantId, name, excludeId = null) {
  const base = slugify(name);
  let slug = base;
  let n = 2;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const params = [tenantId, slug];
    let sql = `SELECT 1 FROM classes_of_service WHERE tenant_id = $1 AND slug = $2`;
    if (excludeId) { params.push(excludeId); sql += ` AND id <> $3`; }
    const res = await asteriskQuery(`${sql} LIMIT 1`, params);
    if (!res.rows.length) return slug;
    slug = `${base}-${n++}`;
  }
}

export class AsteriskCos {
  static async listByTenant(tenantId) {
    const res = await asteriskQuery(
      `${SELECT} WHERE tenant_id = $1 ORDER BY is_default DESC, name ASC`,
      [tenantId]
    );
    return hydrate(res.rows.map(mapCos));
  }

  static async getById(id) {
    const res = await asteriskQuery(`${SELECT} WHERE id = $1`, [id]);
    if (!res.rows.length) return null;
    const [cos] = await hydrate([mapCos(res.rows[0])]);
    return cos;
  }

  static async getDefault(tenantId) {
    const res = await asteriskQuery(
      `${SELECT} WHERE tenant_id = $1 AND is_default = true LIMIT 1`,
      [tenantId]
    );
    return res.rows.length ? mapCos(res.rows[0]) : null;
  }

  /** Ensure a tenant has a default class (slug 'default'); returns it. Idempotent. */
  static async ensureDefault(tenantId) {
    const existing = await AsteriskCos.getDefault(tenantId);
    if (existing) return existing;
    const res = await asteriskQuery(
      `INSERT INTO classes_of_service (tenant_id, name, slug, is_default)
       VALUES ($1, 'Default', 'default', true)
       ON CONFLICT (tenant_id, slug) DO UPDATE SET is_default = true
       RETURNING id`,
      [tenantId]
    );
    return AsteriskCos.getById(res.rows[0].id);
  }

  /** input: { tenantId, name, routeIds:[] } — always a non-default class. */
  static async create(input) {
    const slug = await uniqueSlug(input.tenantId, input.name);
    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO classes_of_service (tenant_id, name, slug, is_default)
         VALUES ($1, $2, $3, false) RETURNING id`,
        [input.tenantId, String(input.name).trim(), slug]
      );
      const cosId = ins.rows[0].id;
      await replaceRoutes(client, cosId, input.routeIds);
      await client.query('COMMIT');
      return AsteriskCos.getById(cosId);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async update(id, input) {
    const current = await AsteriskCos.getById(id);
    if (!current) return null;
    const pool = getAsteriskPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const sets = [];
      const values = [];
      const put = (col, val) => { values.push(val); sets.push(`${col} = $${values.length}`); };
      if (input.name !== undefined) {
        put('name', String(input.name).trim());
        // Keep the default class slug stable ('default'); re-slug custom classes on rename.
        if (!current.isDefault) put('slug', await uniqueSlug(current.tenantId, input.name, id));
      }
      if (sets.length) {
        values.push(id);
        await client.query(
          `UPDATE classes_of_service SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length}`,
          values
        );
      }
      // Membership is only meaningful for non-default classes (default = all routes).
      if (input.routeIds !== undefined && !current.isDefault) {
        await replaceRoutes(client, id, input.routeIds);
      }
      await client.query('COMMIT');
      return AsteriskCos.getById(id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async remove(id) {
    // Default class is protected by the controller; extensions.cos_id FK is ON DELETE SET NULL
    // so orphaned extensions fall back to the default class at generation time.
    await asteriskQuery(`DELETE FROM classes_of_service WHERE id = $1 AND is_default = false`, [id]);
  }
}

async function replaceRoutes(client, cosId, routeIds) {
  await client.query(`DELETE FROM class_of_service_routes WHERE cos_id = $1`, [cosId]);
  const list = Array.isArray(routeIds) ? routeIds : [];
  let seq = 0;
  const seen = new Set();
  for (const routeId of list) {
    if (!routeId || seen.has(routeId)) continue;
    seen.add(routeId);
    await client.query(
      `INSERT INTO class_of_service_routes (cos_id, route_id, seq) VALUES ($1, $2, $3)`,
      [cosId, routeId, seq++]
    );
  }
}
