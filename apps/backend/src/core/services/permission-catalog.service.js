import { PERMISSION_DEFINITIONS } from '@wisecall/types/catalog';
import { query } from '../../config/database.ts';
import { logger } from '../../utils/logger.ts';

/**
 * Brings core.permissions in line with the shared permission catalog.
 *
 * New keys are added with their default role grants. Existing keys only get their description
 * and category refreshed: grants an admin changed, and per-member overrides, are never touched,
 * and nothing is deleted.
 */
export async function syncPermissionCatalog() {
  const grants = PERMISSION_DEFINITIONS.flatMap((p) => p.roles.map((role) => [p.key, role]));
  const { rows: [result] } = await query(
    `WITH catalog AS (
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[]) AS c(key, description, category)
     ), added AS (
       INSERT INTO permissions (key, description, category)
       SELECT key, description, category FROM catalog
       ON CONFLICT (key) DO NOTHING
       RETURNING id, key
     ), updated AS (
       UPDATE permissions p
       SET description = c.description, category = c.category
       FROM catalog c
       WHERE p.key = c.key
         AND (p.description IS DISTINCT FROM c.description OR p.category IS DISTINCT FROM c.category)
       RETURNING p.key
     ), granted AS (
       INSERT INTO role_permissions (role, permission_id)
       SELECT g.role, a.id
       FROM unnest($4::text[], $5::text[]) AS g(key, role)
       JOIN added a ON a.key = g.key
       ON CONFLICT (role, permission_id) DO NOTHING
       RETURNING role
     )
     SELECT (SELECT coalesce(array_agg(key ORDER BY key), '{}') FROM added) AS added,
            (SELECT coalesce(array_agg(key ORDER BY key), '{}') FROM updated) AS updated,
            (SELECT count(*)::int FROM granted) AS grants,
            (SELECT coalesce(array_agg(key ORDER BY key), '{}') FROM permissions WHERE key <> ALL($1)) AS unknown`,
    [
      PERMISSION_DEFINITIONS.map((p) => p.key),
      PERMISSION_DEFINITIONS.map((p) => p.description),
      PERMISSION_DEFINITIONS.map((p) => p.category),
      grants.map(([key]) => key),
      grants.map(([, role]) => role),
    ]
  );

  if (result.added.length || result.updated.length) {
    logger.info(
      { added: result.added, updated: result.updated, grants: result.grants },
      'Permission catalog synced'
    );
  }
  if (result.unknown.length) {
    logger.warn({ keys: result.unknown }, 'Permissions in the database are not in the catalog');
  }
  return result;
}
