import { sipDigits } from './phone-number.js';

/**
 * The inbound routes a tenant's numbers create: each routed number lands like an inbound
 * route on its E.164 digits (how carriers deliver the DID). Numbers aimed at an extension
 * that no longer exists are left out. Used by the config renderer and, read-only, by the
 * Inbound Routes page, so the page shows exactly what is written to Asterisk.
 */
export function numberInboundRoutes(numbers, extensions) {
  const extensionById = new Map(extensions.map((e) => [e.id, e.extension]));
  return numbers
    .filter((n) => n.destType === 'hangup' || (n.destType === 'extension' && extensionById.has(n.extensionId)))
    .map((n) => ({
      numberId: n.id,
      number: n.number,
      type: n.type,
      label: n.label,
      did: sipDigits(n.number),
      destType: n.destType,
      destValue: n.destType === 'extension' ? extensionById.get(n.extensionId) : '',
    }));
}
