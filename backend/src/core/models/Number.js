import { getPool, query } from '../../config/database.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';

function normalizeNumber(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  return digits || raw.replace(/\s+/g, '');
}

function sanitizeType(value) {
  return value === 'primary' ? 'primary' : 'additional';
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    siteId: row.site_id || null,
    siteName: row.site_name || null,
    number: row.number,
    normalizedNumber: row.normalized_number,
    type: row.type || 'additional',
    createdAt: row.created_at ? row.created_at.toISOString() : null,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

async function ensureSiteBelongsToAccount(accountId, siteId, client = null) {
  if (!siteId) return null;
  const executor = client ?? { query };
  const result = await executor.query(
    `SELECT id
     FROM sites
     WHERE id = $1
       AND account_id = $2
     LIMIT 1`,
    [siteId, accountId]
  );
  if (result.rows.length === 0) {
    throw new BadRequestError('Selected site does not belong to the target account.');
  }
  return siteId;
}

async function findByIdForUpdate(accountId, id, client) {
  const result = await client.query(
    `SELECT n.*
     FROM numbers n
     WHERE n.account_id = $1
       AND n.id = $2
     LIMIT 1
     FOR UPDATE`,
    [accountId, id]
  );
  return result.rows.length ? result.rows[0] : null;
}

export class PhoneNumber {
  static normalizeNumber(value) {
    return normalizeNumber(value);
  }

  static mapRow(row) {
    return mapRow(row);
  }

  static async listByAccount(accountId) {
    const result = await query(
      `SELECT n.*, s.name AS site_name
       FROM numbers n
       LEFT JOIN sites s ON s.id = n.site_id
       WHERE n.account_id = $1
       ORDER BY
         CASE WHEN n.type = 'primary' THEN 0 ELSE 1 END,
         n.number ASC`,
      [accountId]
    );
    return result.rows.map(mapRow);
  }

  static async countAssignmentByAccount(accountId, assignedNormalizedNumbers = []) {
    const normalized = Array.from(new Set(
      (Array.isArray(assignedNormalizedNumbers) ? assignedNormalizedNumbers : [])
        .map((value) => normalizeNumber(value))
        .filter(Boolean)
    ));

    const result = normalized.length > 0
      ? await query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE normalized_number = ANY($2::text[]))::int AS assigned
         FROM numbers
         WHERE account_id = $1`,
        [accountId, normalized]
      )
      : await query(
        `SELECT COUNT(*)::int AS total, 0::int AS assigned
         FROM numbers
         WHERE account_id = $1`,
        [accountId]
      );

    const total = Number(result.rows?.[0]?.total || 0);
    const assigned = Number(result.rows?.[0]?.assigned || 0);

    return {
      total,
      assigned,
      unassigned: Math.max(0, total - assigned),
    };
  }

  static async findById(accountId, id) {
    const result = await query(
      `SELECT n.*, s.name AS site_name
       FROM numbers n
       LEFT JOIN sites s ON s.id = n.site_id
       WHERE n.account_id = $1
         AND n.id = $2
       LIMIT 1`,
      [accountId, id]
    );
    if (result.rows.length === 0) {
      throw new NotFoundError('Number');
    }
    return mapRow(result.rows[0]);
  }

  static async create(accountId, data = {}) {
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const number = String(data.number || '').trim();
      if (!number) {
        throw new BadRequestError('Number is required.');
      }
      const normalizedNumber = normalizeNumber(number);
      if (!normalizedNumber) {
        throw new BadRequestError('Number is invalid.');
      }

      const siteId = data.siteId ? String(data.siteId).trim() : null;
      await ensureSiteBelongsToAccount(accountId, siteId, client);

      const result = await client.query(
        `INSERT INTO numbers (
           account_id, site_id, number, normalized_number, type, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
         RETURNING *`,
        [accountId, siteId, number, normalizedNumber, sanitizeType(data.type)]
      );

      await client.query('COMMIT');
      return mapRow(result.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK');
      if (error?.code === '23505' && String(error.constraint || '').includes('idx_numbers_account_normalized')) {
        throw new BadRequestError('That number already exists for this account.');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  static async importMissing(accountId, rows = []) {
    const candidates = new Map();
    for (const row of rows) {
      const number = String(row?.number || '').trim();
      const normalizedNumber = normalizeNumber(number);
      if (!number || !normalizedNumber || candidates.has(normalizedNumber)) {
        continue;
      }
      candidates.set(normalizedNumber, {
        number,
        normalizedNumber,
        type: sanitizeType(row?.type),
      });
    }

    const entries = Array.from(candidates.values());
    if (entries.length === 0) return 0;

    const numbers = entries.map((entry) => entry.number);
    const normalizedNumbers = entries.map((entry) => entry.normalizedNumber);
    const types = entries.map((entry) => entry.type);

    const result = await query(
      `INSERT INTO numbers (
         account_id, site_id, number, normalized_number, type, created_at, updated_at
       )
       SELECT
         $1::uuid,
         NULL::uuid,
         data.number,
         data.normalized_number,
         data.type,
         NOW(),
         NOW()
       FROM UNNEST($2::text[], $3::text[], $4::text[]) AS data(number, normalized_number, type)
       ON CONFLICT (account_id, normalized_number) DO NOTHING
       RETURNING id`,
      [accountId, numbers, normalizedNumbers, types]
    );

    return result.rowCount || 0;
  }

  static async update(accountId, id, patch = {}) {
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const current = await findByIdForUpdate(accountId, id, client);
      if (!current) {
        throw new NotFoundError('Number');
      }

      const number = patch.number !== undefined ? String(patch.number || '').trim() : current.number;
      if (!number) {
        throw new BadRequestError('Number is required.');
      }
      const normalizedNumber = normalizeNumber(number);
      if (!normalizedNumber) {
        throw new BadRequestError('Number is invalid.');
      }

      const siteId = patch.siteId !== undefined
        ? (patch.siteId ? String(patch.siteId).trim() : null)
        : current.site_id;
      await ensureSiteBelongsToAccount(accountId, siteId, client);

      const type = patch.type !== undefined ? sanitizeType(patch.type) : (current.type || 'additional');

      const result = await client.query(
        `UPDATE numbers
         SET site_id = $1,
             number = $2,
             normalized_number = $3,
             type = $4,
             updated_at = NOW()
         WHERE account_id = $5
           AND id = $6
         RETURNING *`,
        [siteId, number, normalizedNumber, type, accountId, id]
      );

      await client.query('COMMIT');
      return mapRow(result.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK');
      if (error?.code === '23505' && String(error.constraint || '').includes('idx_numbers_account_normalized')) {
        throw new BadRequestError('That number already exists for this account.');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  static async remove(accountId, id) {
    const result = await query(
      `DELETE FROM numbers
       WHERE account_id = $1
         AND id = $2
       RETURNING id`,
      [accountId, id]
    );
    return result.rowCount > 0;
  }
}
