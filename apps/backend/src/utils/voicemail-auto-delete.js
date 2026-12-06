// Shared helpers for the per-extension-type voicemail auto-delete feature.
//
// Extension "types" are a WiseCall-only concept (extensions.type): user / department /
// common_area / room. Auto-delete is configured per type with an enable toggle and a
// retention period (days). This module is the single source of truth for the type list
// and for normalizing the stored config shape so the controller, job, and API all agree.

export const VM_AUTO_DELETE_TYPES = ['user', 'department', 'common_area', 'room'];

export const DEFAULT_VM_AUTO_DELETE_DAYS = 30;
export const VM_AUTO_DELETE_MIN_DAYS = 1;
export const VM_AUTO_DELETE_MAX_DAYS = 3650;
export const DEFAULT_VM_AUTO_DELETE_RUN_TIME = '03:00';

function clampDays(value, fallback = DEFAULT_VM_AUTO_DELETE_DAYS) {
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) return fallback;
  if (n < VM_AUTO_DELETE_MIN_DAYS) return VM_AUTO_DELETE_MIN_DAYS;
  if (n > VM_AUTO_DELETE_MAX_DAYS) return VM_AUTO_DELETE_MAX_DAYS;
  return n;
}

/**
 * Normalize the stored per-type config into a complete, well-typed object that always
 * contains all four known types. Missing/invalid entries default to { enabled:false,
 * days:30 } — i.e. auto-delete is OFF unless explicitly enabled (no implicit defaults).
 */
export function sanitizeVmAutoDeleteTypes(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const type of VM_AUTO_DELETE_TYPES) {
    const entry = src[type] && typeof src[type] === 'object' ? src[type] : {};
    out[type] = {
      enabled: Boolean(entry.enabled),
      days: clampDays(entry.days, DEFAULT_VM_AUTO_DELETE_DAYS),
    };
  }
  return out;
}
