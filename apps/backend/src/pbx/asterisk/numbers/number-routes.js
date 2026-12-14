import { sipDigits } from './phone-number.js';

/**
 * The inbound routes a tenant's numbers create: each routed number lands like an inbound
 * route on its E.164 digits (how carriers deliver the DID), and reaches an extension or ring
 * group by its number in the internal context. Numbers aimed at an extension or group that no
 * longer exists are left out. Used by the config renderer and, read-only, by the Inbound
 * Routes page, so the page shows exactly what is written to Asterisk.
 */
export function numberInboundRoutes(numbers, extensions, ringGroups) {
  const dialNumberById = new Map([
    ...extensions.map((e) => [e.id, e.extension]),
    ...ringGroups.map((g) => [g.id, g.number]),
  ]);
  const destValue = (n) => (n.destType === 'hangup' ? '' : dialNumberById.get(n.extensionId || n.ringGroupId));
  return numbers
    .filter((n) => n.destType && destValue(n) !== undefined)
    .map((n) => ({
      numberId: n.id,
      number: n.number,
      type: n.type,
      label: n.label,
      did: sipDigits(n.number),
      destType: n.destType,
      destValue: destValue(n),
    }));
}
