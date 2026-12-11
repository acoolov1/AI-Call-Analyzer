import { sipDigits } from './phone-number.js';

/**
 * Outbound caller ID comes from the tenant's numbers:
 *   extension: its chosen number, else its direct number;
 *   route:     its chosen number, else the tenant's main number.
 * An extension's caller ID rides on each of its endpoints as a channel variable (PJSIP
 * `set_var`); the route dialplan uses it when set and otherwise falls back to the route's.
 */
export const OUTBOUND_CID_VAR = 'WISECALL_OUTCID';

export function callerIdResolver(numbers) {
  const byId = new Map(numbers.map((n) => [n.id, n]));
  const directByExtension = new Map(
    numbers.filter((n) => n.type === 'direct' && n.extensionId).map((n) => [n.extensionId, n])
  );
  const main = numbers.find((n) => n.type === 'main') || null;
  const digits = (number) => (number ? sipDigits(number.number) : '');

  return {
    forExtension: (ext) => digits(byId.get(ext.outboundNumberId) || directByExtension.get(ext.id)),
    forRoute: (route) => digits(byId.get(route.outboundNumberId) || main),
  };
}
