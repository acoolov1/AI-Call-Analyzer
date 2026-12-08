import { AsteriskTrunk } from '../trunks/trunk.model.js';
import { AsteriskServer } from '../servers/server.model.js';
import { getSystemTrunkStatuses } from '../trunks/trunk.service.js';
import { TenantTrunkAccess } from '../trunks/trunk-access.model.js';
import { applySystemConfig } from '../apply.service.js';
import { parseTrunkBody, validateCoherence } from '../trunks/trunk.input.js';
import { isAsteriskDbConfigured } from '../db.js';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

/**
 * Box-level SYSTEM trunks (shared SIP provider lines for a whole Asterisk server, usable by
 * any tenant on that box). Same trunk model/generator as per-tenant trunks — only the scope
 * differs (scope='system', owned by server_id, PJSIP objects named "sys-<name>"). Gated by
 * asterisk_servers.manage (fleet admin), not the per-account asterisk_integration perms.
 */

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

async function resolveServer(req) {
  ensureConfigured();
  const server = await AsteriskServer.getById(req.params.id);
  if (!server) throw new NotFoundError('Asterisk server');
  return server;
}

/** Load a system trunk and assert it belongs to this server (IDOR-safe). */
async function getOwnedTrunk(serverId, trunkId, { internal = false } = {}) {
  const trunk = internal
    ? await AsteriskTrunk.getByIdInternal(trunkId)
    : await AsteriskTrunk.getById(trunkId);
  if (!trunk || trunk.scope !== 'system' || trunk.serverId !== serverId) throw new NotFoundError('Trunk');
  return trunk;
}

export class AsteriskServerTrunkController {
  /** GET /integrations/asterisk/servers/:id/trunks */
  static async list(req, res, next) {
    try {
      const server = await resolveServer(req);
      const trunks = await AsteriskTrunk.listBySystem(server.id);
      res.json({ success: true, data: { server: { id: server.id, name: server.name }, trunks } });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/servers/:id/trunks/status — live reachability (over AMI). */
  static async status(req, res, next) {
    try {
      const server = await resolveServer(req);
      const statuses = await getSystemTrunkStatuses(server.id);
      res.json({ success: true, data: statuses });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/servers/:id/trunks */
  static async create(req, res, next) {
    try {
      const server = await resolveServer(req);
      const input = parseTrunkBody(req.body || {}, { partial: false });

      if (await AsteriskTrunk.existsInSystem(server.id, input.name)) {
        throw new BadRequestError(`A system trunk named "${input.name}" already exists on this box.`);
      }
      if (input.authMode === 'ip') {
        input.register = 'none';
        input.authUsername = '';
        input.authPassword = '';
      }
      validateCoherence({ ...input, authPasswordPresent: Boolean(input.authPassword) });

      const created = await AsteriskTrunk.create({ scope: 'system', serverId: server.id, ...input });

      try {
        await applySystemConfig(server.id);
      } catch (applyErr) {
        logger.error({ serverId: server.id, trunk: input.name, error: applyErr.message }, 'System trunk apply failed');
        return res.status(201).json({
          success: true,
          data: created,
          warning: `Trunk saved but applying to Asterisk failed: ${applyErr.message}`,
        });
      }

      logger.info({ serverId: server.id, trunk: input.name }, 'System trunk created');
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  /** PATCH /integrations/asterisk/servers/:id/trunks/:trunkId */
  static async update(req, res, next) {
    try {
      const server = await resolveServer(req);
      const existing = await getOwnedTrunk(server.id, req.params.trunkId);

      const input = parseTrunkBody(req.body || {}, { partial: true });
      if (input.name && input.name !== existing.name && (await AsteriskTrunk.existsInSystem(server.id, input.name))) {
        throw new BadRequestError(`A system trunk named "${input.name}" already exists on this box.`);
      }

      const eff = { ...existing, ...input };
      if (eff.authMode === 'ip') {
        input.register = 'none';
        input.authUsername = '';
        input.authPassword = '';
        eff.register = 'none';
        eff.authUsername = '';
      }
      validateCoherence({
        ...eff,
        authPasswordPresent: input.authPassword !== undefined ? Boolean(input.authPassword) : existing.hasAuthPassword,
      });

      const updated = await AsteriskTrunk.update(existing.id, input);
      // Connected tenants' routes dial the trunk by name, so they follow a rename.
      const tenantIds = await TenantTrunkAccess.listTenantIds(existing.id);
      try {
        await applySystemConfig(server.id, { tenantIds });
      } catch (applyErr) {
        logger.error({ serverId: server.id, trunkId: existing.id, error: applyErr.message }, 'System trunk update apply failed');
        return res.json({
          success: true,
          data: updated,
          warning: `Trunk updated but applying to Asterisk failed: ${applyErr.message}`,
        });
      }
      res.json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/servers/:id/trunks/:trunkId/secret — reveal decrypted password. */
  static async secret(req, res, next) {
    try {
      const server = await resolveServer(req);
      const trunk = await getOwnedTrunk(server.id, req.params.trunkId, { internal: true });
      res.json({ success: true, data: { name: trunk.name, authUsername: trunk.authUsername, authPassword: trunk.authPassword } });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/servers/:id/trunks/:trunkId */
  static async remove(req, res, next) {
    try {
      const server = await resolveServer(req);
      const trunk = await getOwnedTrunk(server.id, req.params.trunkId);
      // Read the connected tenants first: removing the trunk cascades their access rows.
      const tenantIds = await TenantTrunkAccess.listTenantIds(trunk.id);
      await AsteriskTrunk.remove(trunk.id);
      await applySystemConfig(server.id, { tenantIds });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}
