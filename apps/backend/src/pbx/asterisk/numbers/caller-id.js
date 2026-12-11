import { isOwnedPhoneNumberType } from '@wisecall/types/catalog';

/**
 * Outbound caller ID comes from the tenant's numbers; the first that applies wins:
 *   1. the extension's chosen number, else the number it owns (Direct, or Fax for a fax extension)
 *   2. the outbound route's chosen number
 *   3. the Main number of the extension's site (an extension without a site is on the primary site)
 *   4. the account Main: the primary site's Main
 * 1 and 3 ride on each of the extension's endpoints as channel variables (PJSIP `set_var`),
 * and the route dialplan layers them around 2 and 4 (see route.generator.js).
 */
export const OUTBOUND_CID_VAR = 'WISECALL_OUTCID';
export const SITE_CID_VAR = 'WISECALL_SITECID';

/** The number an extension owns, keyed by extension id. */
function ownedNumbersByExtension(numbers) {
  return new Map(
    numbers.filter((n) => isOwnedPhoneNumberType(n.type) && n.extensionId).map((n) => [n.extensionId, n])
  );
}

/** Caller ID numbers (or null) for a tenant's extensions and routes. */
export function callerIdResolver(numbers, primarySiteId) {
  const byId = new Map(numbers.map((n) => [n.id, n]));
  const ownedByExtension = ownedNumbersByExtension(numbers);
  const mainBySite = new Map(numbers.filter((n) => n.type === 'main' && n.siteId).map((n) => [n.siteId, n]));
  const accountMain = mainBySite.get(primarySiteId) || null;

  return {
    accountMain,
    extensionNumber: (ext) => byId.get(ext.outboundNumberId) || ownedByExtension.get(ext.id) || null,
    routeNumber: (route) => byId.get(route.outboundNumberId) || null,
    siteMain: (ext) => (ext.siteId && mainBySite.get(ext.siteId)) || accountMain,
  };
}
