import { ast22 } from './ast22.js';
import { ast24 } from './ast24.js';

const PROFILES = {
  22: ast22,
  24: ast24,
};

/** Resolve a version profile by major version (defaults to the 22 baseline). */
export function getVersionProfile(version) {
  const key = String(version || '22').split('.')[0];
  return PROFILES[key] || ast22;
}

export { ast22, ast24 };
