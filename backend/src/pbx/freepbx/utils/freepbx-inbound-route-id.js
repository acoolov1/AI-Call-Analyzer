export function parseInboundRouteId(routeId = '') {
  const parts = String(routeId || '').split('/');
  return {
    extension: parts[0] || '',
    cidnum: parts.slice(1).join('/') || '',
  };
}
