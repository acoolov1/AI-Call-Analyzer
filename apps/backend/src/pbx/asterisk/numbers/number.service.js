import { AsteriskNumber } from './number.model.js';
import { BadRequestError } from '../../../utils/errors.ts';

/** Fax numbers ring fax extensions only, and fax extensions only take fax numbers. */
export function numberFitsExtension(numberType, extensionType) {
  return (numberType === 'fax') === (extensionType === 'fax');
}

/** The type of number an extension can own: Fax for a fax extension, otherwise Direct. */
export function ownedNumberType(extensionType) {
  return extensionType === 'fax' ? 'fax' : 'direct';
}

async function tenantNumber(tenantId, numberId) {
  const number = await AsteriskNumber.getById(String(numberId));
  if (!number || number.tenantId !== tenantId) {
    throw new BadRequestError('The selected number does not belong to this account.');
  }
  return number;
}

/** A caller ID pick: one of the tenant's numbers (not fax), or null for the default. */
export async function parseCallerIdNumberId(tenantId, value) {
  if (!value) return null;
  const number = await tenantNumber(tenantId, value);
  if (number.type === 'fax') throw new BadRequestError('A fax number cannot be used as caller ID.');
  return number.id;
}

/**
 * The number an extension owns: an unassigned Direct number (Fax for a fax extension), or
 * null for none. `extension` is { id, type }; id is null while creating.
 */
export async function parseOwnedNumberId(tenantId, value, extension) {
  if (!value) return null;
  const number = await tenantNumber(tenantId, value);
  const expected = ownedNumberType(extension.type);
  if (number.type !== expected) {
    throw new BadRequestError(expected === 'fax'
      ? 'A fax extension can only be assigned a Fax number.'
      : 'Only Direct numbers can be assigned to an extension.');
  }
  if (number.destType && number.extensionId !== extension.id) {
    throw new BadRequestError(`${number.number} is already assigned elsewhere.`);
  }
  return number.id;
}
