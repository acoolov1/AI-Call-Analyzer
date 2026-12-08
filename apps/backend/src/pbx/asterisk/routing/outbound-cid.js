import { BadRequestError } from '../../../utils/errors.ts';

/**
 * Outbound caller ID (FreePBX precedence): an extension's own outbound CID wins over the
 * route's. Each of the extension's endpoints carries it as a channel variable (PJSIP
 * `set_var`), and the route dialplan picks it up before dialing the trunk, falling back to
 * the route CID when the extension has none.
 */
export const OUTBOUND_CID_VAR = 'WISECALL_OUTCID';

const CID_NUMBER = /^\+?\d{2,20}$/;

/** Validate user input: digits with an optional leading +, or empty (= none). */
export function parseOutboundCid(value, label = 'Outbound caller ID') {
  const cid = String(value ?? '').replace(/[\s()-]/g, '');
  if (!cid) return null;
  if (!CID_NUMBER.test(cid)) {
    throw new BadRequestError(`${label} must be a phone number (digits, optional leading +).`);
  }
  return cid;
}

/** Stored value safe to write into config, or '' (rows saved before validation existed). */
export function configOutboundCid(value) {
  const cid = String(value || '').trim();
  return CID_NUMBER.test(cid) ? cid : '';
}
