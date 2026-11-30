import { AsteriskTrunk } from '../pbx/asterisk/trunks/trunk.model.js';
import { AsteriskTenant } from '../pbx/asterisk/tenant/tenant.model.js';
import { applyTrunks, getTrunkStatuses } from '../pbx/asterisk/trunks/trunk.service.js';
import { isAsteriskDbConfigured } from '../config/asterisk-database.js';
import { resolveTargetAccountId } from '../utils/account-scope.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

function ensureConfigured() {
  if (!isAsteriskDbConfigured()) {
    throw new BadRequestError(
      'The Asterisk database is not configured. Set ASTERISK_DATABASE_URL and run setup-asterisk-db.'
    );
  }
}

async function resolveTenant(req) {
  const accountId = await resolveTargetAccountId(req);
  if (!accountId) throw new BadRequestError('No account context available');
  const tenant = await AsteriskTenant.findActiveByAccountId(accountId);
  if (!tenant) throw new BadRequestError('This account is not connected to an Asterisk tenant.');
  return tenant;
}

const AUTH_MODES = ['ip', 'userpass'];
const REGISTER_MODES = ['none', 'send'];
const TRANSPORTS = ['', 'udp', 'tcp', 'tls'];

/** Validate + normalize the shared trunk fields from a request body. */
function parseTrunkBody(b, { partial = false } = {}) {
  const out = {};

  if (b.name !== undefined || !partial) {
    const name = String(b.name || '').trim();
    if (!name || name.length > 120) throw new BadRequestError('Trunk name is required (max 120 chars).');
    out.name = name;
  }
  if (b.sipServer !== undefined || !partial) {
    const sipServer = String(b.sipServer || '').trim();
    if (!sipServer) throw new BadRequestError('SIP server (provider host) is required.');
    out.sipServer = sipServer;
  }
  if (b.sipServerPort !== undefined) {
    const port = Number(b.sipServerPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestError('SIP server port must be 1-65535.');
    out.sipServerPort = port;
  }
  const authMode = b.authMode !== undefined ? String(b.authMode).trim().toLowerCase() : (partial ? undefined : 'ip');
  if (authMode !== undefined) {
    if (!AUTH_MODES.includes(authMode)) throw new BadRequestError("Auth mode must be 'ip' or 'userpass'.");
    out.authMode = authMode;
  }
  if (b.register !== undefined) {
    const register = String(b.register).trim().toLowerCase();
    if (!REGISTER_MODES.includes(register)) throw new BadRequestError("Registration must be 'none' or 'send'.");
    out.register = register;
  }
  if (b.transport !== undefined) {
    const transport = String(b.transport || '').trim().toLowerCase();
    if (!TRANSPORTS.includes(transport)) throw new BadRequestError('Transport must be udp, tcp, tls, or empty.');
    out.transport = transport;
  }
  if (b.authUsername !== undefined) out.authUsername = String(b.authUsername || '').trim();
  if (b.authPassword !== undefined) out.authPassword = String(b.authPassword || '');
  if (b.fromDomain !== undefined) out.fromDomain = String(b.fromDomain || '').trim();
  if (b.fromUser !== undefined) out.fromUser = String(b.fromUser || '').trim();
  if (b.matchHosts !== undefined) out.matchHosts = String(b.matchHosts || '').trim();
  if (b.codecs !== undefined) out.codecs = String(b.codecs || '').trim();
  if (b.expiration !== undefined) out.expiration = Number(b.expiration) || 300;
  if (b.qualifyFrequency !== undefined) out.qualifyFrequency = Number(b.qualifyFrequency) || 60;
  if (b.maxChannels !== undefined) out.maxChannels = b.maxChannels ? Number(b.maxChannels) : null;
  if (b.outboundCid !== undefined) out.outboundCid = String(b.outboundCid || '').trim();
  if (b.context !== undefined) out.context = String(b.context || '').trim();
  if (b.disabled !== undefined) out.disabled = Boolean(b.disabled);
  if (b.extra !== undefined && typeof b.extra === 'object') out.extra = b.extra;

  return out;
}

/** Cross-field rules shared by create/update (operates on the effective merged values). */
function validateCoherence(eff) {
  if (eff.authMode === 'userpass') {
    if (!eff.authUsername) throw new BadRequestError('Auth username is required for a credentials trunk.');
    if (eff.register === 'send' && !eff.authPasswordPresent) {
      throw new BadRequestError('A secret is required to register (send) a credentials trunk.');
    }
  }
}

/**
 * Per-account Asterisk trunks (external SIP provider lines). Gated by
 * asterisk_integration.view/edit. DB is the source of truth; every change regenerates +
 * reloads the tenant's PJSIP/dialplan on the server (FreePBX/VitalPBX model).
 */
export class AsteriskTrunkController {
  /** GET /integrations/asterisk/trunks */
  static async list(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const trunks = await AsteriskTrunk.listByTenant(tenant.id);
      res.json({
        success: true,
        data: { tenant: { id: tenant.id, domain: tenant.domain, tenantIdTag: tenant.tenantIdTag }, trunks },
      });
    } catch (error) {
      next(error);
    }
  }

  /** GET /integrations/asterisk/trunks/status — live reachability map (over AMI). */
  static async status(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const statuses = await getTrunkStatuses(tenant);
      res.json({ success: true, data: statuses });
    } catch (error) {
      next(error);
    }
  }

  /** POST /integrations/asterisk/trunks */
  static async create(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const input = parseTrunkBody(req.body || {}, { partial: false });

      if (await AsteriskTrunk.existsInTenant(tenant.id, input.name)) {
        throw new BadRequestError(`A trunk named "${input.name}" already exists for this tenant.`);
      }
      // IP trunks never register and carry no credentials.
      if (input.authMode === 'ip') {
        input.register = 'none';
        input.authUsername = '';
        input.authPassword = '';
      }
      validateCoherence({ ...input, authPasswordPresent: Boolean(input.authPassword) });

      const created = await AsteriskTrunk.create({ tenantId: tenant.id, ...input });

      try {
        await applyTrunks(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, trunk: input.name, error: applyErr.message }, 'Trunk apply failed');
        return res.status(201).json({
          success: true,
          data: created,
          warning: `Trunk saved but applying to Asterisk failed: ${applyErr.message}`,
        });
      }

      logger.info({ tenantId: tenant.id, trunk: input.name }, 'Asterisk trunk created');
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  /** PATCH /integrations/asterisk/trunks/:id */
  static async update(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const existing = await AsteriskTrunk.getById(req.params.id);
      if (!existing || existing.tenantId !== tenant.id) throw new NotFoundError('Trunk');

      const input = parseTrunkBody(req.body || {}, { partial: true });
      if (input.name && input.name !== existing.name && (await AsteriskTrunk.existsInTenant(tenant.id, input.name))) {
        throw new BadRequestError(`A trunk named "${input.name}" already exists for this tenant.`);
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
      try {
        await applyTrunks(tenant.id);
      } catch (applyErr) {
        logger.error({ tenantId: tenant.id, trunkId: existing.id, error: applyErr.message }, 'Trunk update apply failed');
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

  /** GET /integrations/asterisk/trunks/:id/secret — reveal decrypted auth password. */
  static async secret(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const trunk = await AsteriskTrunk.getByIdInternal(req.params.id);
      if (!trunk || trunk.tenantId !== tenant.id) throw new NotFoundError('Trunk');
      res.json({ success: true, data: { name: trunk.name, authUsername: trunk.authUsername, authPassword: trunk.authPassword } });
    } catch (error) {
      next(error);
    }
  }

  /** DELETE /integrations/asterisk/trunks/:id */
  static async remove(req, res, next) {
    try {
      ensureConfigured();
      const tenant = await resolveTenant(req);
      const trunk = await AsteriskTrunk.getById(req.params.id);
      if (!trunk || trunk.tenantId !== tenant.id) throw new NotFoundError('Trunk');
      await AsteriskTrunk.remove(trunk.id);
      await applyTrunks(tenant.id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}
