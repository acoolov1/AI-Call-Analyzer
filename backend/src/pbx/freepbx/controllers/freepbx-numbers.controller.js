import { AccountSettings } from '../../../core/models/AccountSettings.js';
import { PhoneNumber } from '../../../core/models/Number.js';
import { FreepbxGraphqlService } from '../services/freepbx-graphql.service.js';
import { FreepbxInboundRoutesService } from '../services/freepbx-inbound-routes.service.js';
import { resolveTargetAccountId } from '../../../utils/account-scope.js';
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

function shouldManageRoute(numberRecord) {
  return Boolean(String(numberRecord || '').trim());
}

function normalizeDid(value) {
  return PhoneNumber.normalizeNumber(value);
}

function normalizeRouteText(value) {
  return String(value ?? '').trim();
}

async function loadLiveBlankCidRoutes(settings) {
  const rawRoutes = await FreepbxInboundRoutesService.loadAllRoutesForMutation(settings);
  return rawRoutes
    .filter((route) => !String(route.cidnum || '').trim())
    .map((route) => ({
      ...route,
      normalizedExtension: normalizeDid(route.extension),
    }));
}

function findRouteForNumber(routes, numberRecord) {
  const normalizedNumber = normalizeDid(numberRecord?.number || numberRecord?.normalizedNumber || '');
  if (!normalizedNumber) return null;
  return routes.find((route) => route.normalizedExtension === normalizedNumber) || null;
}

function resolveManagedRoute(routes, { routeId = null, currentNumber = null, nextNumber = null } = {}) {
  if (routeId) {
    const exactRoute = routes.find((route) => route.id === routeId);
    if (exactRoute) return exactRoute;
  }

  return (
    (currentNumber ? findRouteForNumber(routes, currentNumber) : null)
    || (nextNumber ? findRouteForNumber(routes, nextNumber) : null)
    || null
  );
}

function mapNumberWithRoute(number, route = null) {
  return {
    ...number,
    isAssigned: Boolean(route),
    routeId: route?.id || null,
    description: route?.description || null,
    rawDestination: route?.destination || null,
    destinationLabel: null,
  };
}

async function syncNumberRoute(settings, {
  routeId = null,
  currentNumber = null,
  nextNumber = null,
  description = '',
  destination = '',
} = {}) {
  const routes = await loadLiveBlankCidRoutes(settings);
  const currentRoute = resolveManagedRoute(routes, { routeId, currentNumber, nextNumber });
  const wantsRoute = shouldManageRoute(destination);
  const normalizedDescription = normalizeRouteText(description);
  const normalizedDestination = normalizeRouteText(destination);

  if (!wantsRoute || !nextNumber) {
    if (currentRoute) {
      await FreepbxGraphqlService.removeInboundRoute(settings, currentRoute.id);
      return { changed: true, route: null };
    }
    return { changed: false, route: null };
  }

  if (currentRoute) {
    const unchanged = (
      normalizeDid(currentRoute.extension) === normalizeDid(nextNumber.number)
      && normalizeRouteText(currentRoute.description) === normalizedDescription
      && normalizeRouteText(currentRoute.destination) === normalizedDestination
    );

    if (unchanged) {
      return { changed: false, route: currentRoute };
    }

    const result = await FreepbxGraphqlService.updateInboundRoute(settings, {
      extension: nextNumber.number,
      cidnum: '',
      oldExtension: currentRoute.extension || '',
      oldCidnum: currentRoute.cidnum || '',
      description: normalizedDescription,
      destination: normalizedDestination,
    });
    return { changed: true, route: result.inboundRoute };
  }

  const result = await FreepbxGraphqlService.addInboundRoute(settings, {
    extension: nextNumber.number,
    cidnum: '',
    description: normalizedDescription,
    destination: normalizedDestination,
  });
  return { changed: true, route: result.inboundRoute };
}

async function buildNumberList(accountId) {
  let numbers = await PhoneNumber.listByAccount(accountId);
  try {
    const settings = await AccountSettings.getFreepbxSettings(accountId);
    const liveRoutes = await loadLiveBlankCidRoutes(settings);
    const knownNumbers = new Set(numbers.map((number) => number.normalizedNumber));
    const missingNumbers = liveRoutes
      .filter((route) => route.normalizedExtension && !knownNumbers.has(route.normalizedExtension))
      .map((route) => ({
        number: route.extension,
        type: 'additional',
      }));

    if (missingNumbers.length > 0) {
      const importedCount = await PhoneNumber.importMissing(accountId, missingNumbers);
      if (importedCount > 0) {
        numbers = await PhoneNumber.listByAccount(accountId);
      }
    }

    const liveRouteByNormalizedNumber = new Map();
    for (const route of liveRoutes) {
      if (route.normalizedExtension && !liveRouteByNormalizedNumber.has(route.normalizedExtension)) {
        liveRouteByNormalizedNumber.set(route.normalizedExtension, route);
      }
    }

    return {
      totalCount: numbers.length,
      numbers: numbers.map((number) => mapNumberWithRoute(
        number,
        liveRouteByNormalizedNumber.get(number.normalizedNumber) || null
      )),
    };
  } catch (error) {
    logger.warn({ accountId, error: error.message }, 'Failed to load live FreePBX routes for numbers list');
    return {
      totalCount: numbers.length,
      numbers: numbers.map((number) => mapNumberWithRoute(number)),
    };
  }
}

export class FreepbxNumbersController {
  static async list(req, res, next) {
    try {
      await requirePermission(req, 'numbers.view');
      const accountId = await resolveTargetAccountId(req);
      const result = await buildNumberList(accountId);
      res.json({ data: result });
    } catch (error) {
      next(error);
    }
  }

  static async create(req, res, next) {
    try {
      await requirePermission(req, 'numbers.edit');
      const accountId = await resolveTargetAccountId(req);
      const { number, type, siteId, description, destination } = req.body || {};

      let created = await PhoneNumber.create(accountId, { number, type, siteId });
      let routeChanged = false;

      if (shouldManageRoute(destination)) {
        const settings = await AccountSettings.getFreepbxSettings(accountId);
        const check = requireGraphqlCreds(settings);
        if (!check.ok) {
          await PhoneNumber.remove(accountId, created.id);
          return res.status(400).json({ success: false, error: check.error });
        }

        try {
          const syncResult = await syncNumberRoute(settings, {
            nextNumber: created,
            description,
            destination,
          });
          routeChanged = syncResult.changed;
          if (routeChanged) {
            try {
              await FreepbxGraphqlService.applyConfig(settings);
            } catch (reloadErr) {
              logger.warn({ error: reloadErr.message, numberId: created.id }, 'Number created but config reload failed');
            }
          }
        } catch (error) {
          try {
            await PhoneNumber.remove(accountId, created.id);
          } catch (cleanupErr) {
            logger.warn({ error: cleanupErr.message, numberId: created.id }, 'Failed to clean up number after create error');
          }
          throw error;
        }
      }

      const listResult = await buildNumberList(accountId);
      created = listResult.numbers.find((item) => item.id === created.id) || created;

      res.status(201).json({
        data: {
          success: true,
          number: created,
          routeUpdated: routeChanged,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async update(req, res, next) {
    try {
      await requirePermission(req, 'numbers.edit');
      const accountId = await resolveTargetAccountId(req);
      const numberId = req.params.id;
      const current = await PhoneNumber.findById(accountId, numberId);
      const { number, type, siteId, routeId = null, description, destination } = req.body || {};

      let updated = await PhoneNumber.update(accountId, numberId, {
        number,
        type,
        siteId,
      });

      const shouldSyncRouteNow = Boolean(routeId) || shouldManageRoute(destination);

      if (shouldSyncRouteNow) {
        const settings = await AccountSettings.getFreepbxSettings(accountId);
        const check = requireGraphqlCreds(settings);
        if (!check.ok) {
          await PhoneNumber.update(accountId, numberId, current);
          return res.status(400).json({ success: false, error: check.error });
        }

        try {
          const syncResult = await syncNumberRoute(settings, {
            routeId: routeId ? String(routeId) : null,
            currentNumber: current,
            nextNumber: updated,
            description,
            destination,
          });

          if (syncResult.changed) {
            try {
              await FreepbxGraphqlService.applyConfig(settings);
            } catch (reloadErr) {
              logger.warn({ error: reloadErr.message, numberId }, 'Number updated but config reload failed');
            }
          }
        } catch (error) {
          await PhoneNumber.update(accountId, numberId, current);
          throw error;
        }
      }

      const listResult = await buildNumberList(accountId);
      updated = listResult.numbers.find((item) => item.id === numberId) || updated;

      res.json({
        data: {
          success: true,
          number: updated,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      await requirePermission(req, 'numbers.delete');
      const accountId = await resolveTargetAccountId(req);
      const current = await PhoneNumber.findById(accountId, req.params.id);
      const settings = await AccountSettings.getFreepbxSettings(accountId);
      const check = requireGraphqlCreds(settings);
      if (!check.ok) return res.status(400).json({ success: false, error: check.error });

      const syncResult = await syncNumberRoute(settings, { currentNumber: current, nextNumber: null });
      if (syncResult.changed) {
        try {
          await FreepbxGraphqlService.applyConfig(settings);
        } catch (reloadErr) {
          logger.warn({ error: reloadErr.message, numberId: current.id }, 'Number deleted but config reload failed');
        }
      }

      await PhoneNumber.remove(accountId, req.params.id);
      res.json({
        data: {
          success: true,
          deletedId: req.params.id,
        },
      });
    } catch (error) {
      next(error);
    }
  }
}
