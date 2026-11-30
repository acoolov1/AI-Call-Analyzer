import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { FreepbxInboundRoutesService } from '../services/freepbx-inbound-routes.service.js';
import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
import { parseInboundRouteId } from '../utils/freepbx-inbound-route-id.js';
import { logger } from '../../../utils/logger.js';
import { requirePermission } from '../../../utils/require-permission.js';

function requireGraphqlCreds(settings) {
  if (!settings?.graphql_client_id || !settings?.graphql_client_secret) {
    return {
      ok: false,
      error: 'GraphQL API credentials (Client ID and Secret) are required. Configure them in FreePBX Integration settings.',
    };
  }
  const host = settings.graphql_host || settings.ssh_host || settings.host || '';
  if (!host) {
    return { ok: false, error: 'No FreePBX host configured for GraphQL API.' };
  }
  return { ok: true };
}

export class FreepbxInboundRoutesController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'inbound_routes.view');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireGraphqlCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const [result, rawRoutes] = await Promise.all([
        FreepbxGraphqlService.fetchAllInboundRoutes(settings, { includeDestinationConnection: false }),
        FreepbxInboundRoutesService.loadAllRoutesForMutation(settings),
      ]);
      const rawById = new Map(rawRoutes.map((route) => [route.id, route]));
      const routes = result.routes.map((route) => ({
        ...route,
        destination: rawById.get(route.id)?.destination || route.destination || '',
        rawDestination: rawById.get(route.id)?.destination || '',
      }));
      res.json({ data: { ...result, routes } });
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'inbound_routes.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireGraphqlCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const { extension, cidnum, description, destination } = req.body;
      if (!destination) {
        return res.status(400).json({ success: false, error: 'Destination is required.' });
      }

      const result = await FreepbxGraphqlService.addInboundRoute(settings, {
        extension,
        cidnum, description, destination,
      });

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ error: reloadErr.message }, 'Inbound route created but config reload failed');
      }

      res.json({ data: { success: true, route: result.inboundRoute } });
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'inbound_routes.edit');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireGraphqlCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const routeId = decodeURIComponent(req.params.routeId);
      const { extension, cidnum, description, destination } = req.body;
      if (!destination) {
        return res.status(400).json({ success: false, error: 'Destination is required.' });
      }

      const { extension: oldExtension, cidnum: oldCidnum } = parseInboundRouteId(routeId);

      const result = await FreepbxGraphqlService.updateInboundRoute(settings, {
        extension: extension ?? oldExtension,
        cidnum: cidnum ?? oldCidnum,
        oldExtension,
        oldCidnum,
        description,
        destination,
      });

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ error: reloadErr.message }, 'Inbound route updated but config reload failed');
      }

      res.json({ data: { success: true, route: result.inboundRoute } });
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'inbound_routes.delete');
      const accountId = await resolveTargetAccountId(req);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireGraphqlCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const routeId = decodeURIComponent(req.params.routeId);
      await FreepbxGraphqlService.removeInboundRoute(settings, routeId);

      try {
        await FreepbxGraphqlService.applyConfig(settings);
      } catch (reloadErr) {
        logger.warn({ routeId, error: reloadErr.message }, 'Inbound route removed but config reload failed');
      }

      res.json({ data: { success: true, deletedId: routeId } });
    } catch (error) {
      next(error);
    }
  }
}
