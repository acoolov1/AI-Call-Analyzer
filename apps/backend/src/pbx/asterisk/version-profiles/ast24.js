/**
 * Version profile for Asterisk 24 — STUB for a future LTS. Inherits the Asterisk 22
 * baseline and overrides only what differs. Not used for provisioning in Phase 1;
 * present so the fleet can carry mixed versions and config generation can branch
 * cleanly once Asterisk 24 behavior is finalized.
 */
import { ast22 } from './ast22.js';

export const ast24 = {
  ...ast22,
  version: '24',
  label: 'Asterisk 24 (LTS) — not yet supported for provisioning',
  notes: 'Stub profile inheriting the Asterisk 22 baseline. Override version-specific differences here before enabling provisioning.',
};
