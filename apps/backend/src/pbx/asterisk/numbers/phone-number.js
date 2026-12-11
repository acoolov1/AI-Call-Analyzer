import { BadRequestError } from '../../../utils/errors.ts';

/**
 * Phone numbers are stored in E.164 (`+<country><national>`). Input may be typed with
 * spaces, dashes or brackets; a bare 10-digit number is a North American number.
 */
const E164 = /^\+[1-9]\d{7,14}$/;

/** E.164 form of `value`, or null when it isn't a phone number. */
export function tryE164(value) {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  const e164 = `+${!raw.startsWith('+') && digits.length === 10 ? '1' : ''}${digits}`;
  return E164.test(e164) ? e164 : null;
}

/** E.164 form of user input; rejects anything that isn't a phone number. */
export function toE164(value) {
  const e164 = tryE164(value);
  if (!e164) {
    throw new BadRequestError('Enter a valid phone number, e.g. +1 717 555 0100 or 7175550100.');
  }
  return e164;
}

/** Digits as carriers send and expect them in SIP: E.164 without the leading +. */
export function sipDigits(e164) {
  return String(e164 || '').replace(/^\+/, '');
}
