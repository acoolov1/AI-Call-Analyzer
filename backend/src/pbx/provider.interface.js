/**
 * PBX provider abstraction.
 *
 * wisecall supports more than one PBX backend per account:
 *   - 'freepbx'  : the existing per-account FreePBX instance (unchanged).
 *   - 'asterisk' : a multi-tenant Asterisk server managed directly by wisecall.
 *
 * Phase 2+ feature components (extensions, trunks, routes, ...) should resolve the
 * active provider for an account via getProvider() in ./index.js and call through a
 * common contract rather than importing FreePBX services directly. In Phase 1 only
 * the provider TYPE resolution and the Asterisk tenant descriptor are needed; the
 * full component contract is defined here as a reference for later phases.
 *
 * @typedef {Object} PbxProvider
 * @property {'freepbx'|'asterisk'} type
 * @property {object|null} tenant  Asterisk tenant descriptor when type === 'asterisk'.
 *
 * Reference contract (implemented incrementally in later phases):
 *   extensions.list(ctx)            -> Extension[]
 *   extensions.create(ctx, input)   -> Extension
 *   extensions.update(ctx, id, p)   -> Extension
 *   extensions.remove(ctx, id)      -> void
 *   trunks.list(ctx)                -> Trunk[]
 *   ...                              (routes, ringGroups, ivr, queues, voicemail)
 *   apply(ctx)                      -> regenerate config + reload
 */

export const PBX_PROVIDER = Object.freeze({
  FREEPBX: 'freepbx',
  ASTERISK: 'asterisk',
});
