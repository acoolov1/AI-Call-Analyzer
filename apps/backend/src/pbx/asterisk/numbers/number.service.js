import { AsteriskNumber } from './number.model.js';
import { BadRequestError } from '../../../utils/errors.ts';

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

/** A direct-number pick for `extensionId`: an unassigned direct number, or null for none. */
export async function parseDirectNumberId(tenantId, value, extensionId = null) {
  if (!value) return null;
  const number = await tenantNumber(tenantId, value);
  if (number.type !== 'direct') throw new BadRequestError('Only Direct numbers can be assigned to an extension.');
  if (number.extensionId && number.extensionId !== extensionId) {
    throw new BadRequestError(`${number.number} is already another extension's direct number.`);
  }
  return number.id;
}
