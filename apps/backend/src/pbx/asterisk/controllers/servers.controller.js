import { AsteriskServer } from '../servers/server.model.js';
import { AsteriskTenant } from '../tenant/tenant.model.js';
import { checkServerHealth } from '../servers/health.service.js';
import { provisionServer } from '../servers/provisioning/orchestrator.js';
import { verifyServerDns, issueCertificate } from '../servers/tls.service.js';
import { isAsteriskDbConfigured } from '../db.js';
import { config } from '../../../config/env.ts';
import { BadRequestError, NotFoundError } from '../../../utils/errors.ts';
import { logger } from '../../../utils/logger.ts';

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

/**
 * Fleet management of Asterisk servers. Gated by `asterisk_servers.view/edit/delete`
 * (super-admin / platform operator), not per-account.
 */
export class AsteriskServersController {
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const servers = await AsteriskServer.listWithCounts();
      res.json({ success: true, data: servers });
    } catch (error) {
      next(error);
    }
  }

  static async get(req, res, next) {
    try {
      ensureConfigured();
      const server = await AsteriskServer.getById(req.params.id);
      if (!server) throw new NotFoundError('Asterisk server');
      res.json({ success: true, data: server });
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      ensureConfigured();
      const b = req.body || {};
      if (!b.name || !b.sshHost) {
        throw new BadRequestError('name and sshHost are required');
      }
      if (!b.sshPrivateKey && !b.sshPassword) {
        throw new BadRequestError('An SSH private key (or password) is required to manage the server');
      }
      const baseDomain = (b.baseDomain || config.asterisk.defaultBaseDomain || '').trim();
      if (!baseDomain) throw new BadRequestError('baseDomain is required');

      const server = await AsteriskServer.create({
        ...b,
        baseDomain,
        targetVersion: b.targetVersion || config.asterisk.defaultVersion || '22',
      });
      logger.info({ serverId: server.id, name: server.name }, 'Asterisk server registered');
      res.status(201).json({ success: true, data: server });
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      ensureConfigured();
      const server = await AsteriskServer.update(req.params.id, req.body || {});
      if (!server) throw new NotFoundError('Asterisk server');
      res.json({ success: true, data: server });
    } catch (error) {
      next(error);
    }
  }

  /** PUT /servers/:id/signups { enabled } — whether new sign-ups may be placed here. */
  static async setSignups(req, res, next) {
    try {
      ensureConfigured();
      if (typeof req.body?.enabled !== 'boolean') throw new BadRequestError('enabled must be true or false');
      const server = await AsteriskServer.setAcceptsSignups(req.params.id, req.body.enabled);
      if (!server) throw new NotFoundError('Asterisk server');
      res.json({ success: true, data: server });
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const server = await AsteriskServer.getById(req.params.id);
      if (!server) throw new NotFoundError('Asterisk server');
      // Match the DB: tenants.server_id is ON DELETE RESTRICT, so ANY tenant row (disabled
      // included) blocks the delete. Count them all so we fail with a clean message rather
      // than letting a leftover disabled tenant surface as a raw FK error.
      const tenantCount = await AsteriskTenant.countByServer(server.id);
      if (tenantCount > 0) {
        throw new BadRequestError(
          `Cannot delete server with ${tenantCount} tenant(s). Move or remove them first.`
        );
      }
      // The servers row delete cascades the on-box-agnostic records: system trunks
      // (trunks.server_id) and their tenant associations (tenant_trunk_access.trunk_id),
      // plus the TLS columns that live on the row itself.
      await AsteriskServer.remove(server.id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  /** Run the composite health check (SSH + AMI + ARI + version + include present). */
  static async health(req, res, next) {
    try {
      ensureConfigured();
      const result = await checkServerHealth(req.params.id);
      res.json({ success: true, data: result });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /**
   * Kick off provisioning as a BACKGROUND job: install Asterisk 22 (from source),
   * harden it, lay down the wisecall config tree, and set up TLS/WSS. This returns
   * immediately (202) with status 'provisioning'; the long-running work streams
   * progress into last_health.provision, which the UI polls via GET /servers.
   */
  static async provision(req, res, next) {
    try {
      ensureConfigured();
      const server = await AsteriskServer.getById(req.params.id);
      if (!server) throw new NotFoundError('Asterisk server');

      if (server.status === 'provisioning') {
        throw new BadRequestError('Provisioning is already in progress for this server.');
      }

      const serverId = req.params.id;
      // Mark as provisioning before responding so the UI immediately reflects it.
      await AsteriskServer.setProvisionProgress(
        serverId,
        { status: 'running', phase: 'starting', startedAt: new Date().toISOString() },
        'provisioning'
      );

      // Fire-and-forget: the orchestrator manages all its own DB state + error handling.
      provisionServer(serverId).catch((error) => {
        logger.error({ serverId, error: error.message }, 'Background provisioning crashed');
        AsteriskServer.setProvisionProgress(
          serverId,
          { status: 'failed', phase: 'crashed', error: error.message, finishedAt: new Date().toISOString() },
          'offline'
        ).catch(() => {});
      });

      res.status(202).json({ success: true, data: { status: 'provisioning', serverId } });
    } catch (error) {
      next(error);
    }
  }

  /** Check whether the requested node FQDN resolves to this box (gates the issue button). */
  static async verifyDns(req, res, next) {
    try {
      ensureConfigured();
      const { fqdn } = req.body || {};
      if (!fqdn) throw new BadRequestError('fqdn is required');
      const result = await verifyServerDns(req.params.id, fqdn);
      res.json({ success: true, data: result });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }

  /**
   * Issue + install a real Let's Encrypt cert (HTTP-01) for the node FQDN so ARI/WSS are
   * served over trusted TLS. Synchronous: certbot standalone typically completes in under
   * a minute. Returns the updated server + refreshed health snapshot.
   */
  static async issueCert(req, res, next) {
    try {
      ensureConfigured();
      const { fqdn, email } = req.body || {};
      if (!fqdn) throw new BadRequestError('fqdn is required');
      const result = await issueCertificate(req.params.id, { fqdn, email });
      res.json({ success: true, data: result });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return next(new NotFoundError('Asterisk server'));
      next(error);
    }
  }
}
