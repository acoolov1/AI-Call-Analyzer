/**
 * Where an inbound call can be sent. Shared by inbound routes and numbers so both offer the
 * same destinations; the route generator turns each into dialplan.
 */
export const DESTINATION_TYPES = ['extension', 'hangup'];

export function isDestinationType(value) {
  return DESTINATION_TYPES.includes(value);
}
