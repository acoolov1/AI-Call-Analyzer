import { AsteriskRingGroup } from './ring-group.model.js';
import { AsteriskExtension } from '../extensions/extension.model.js';
import { BadRequestError } from '../../../utils/errors.ts';

/** Extensions and ring groups share the tenant's dial plan, so a number can be only one of them. */
export async function assertDialNumberFree(tenantId, number) {
  if (await AsteriskExtension.existsInTenant(tenantId, number)) {
    throw new BadRequestError(`Extension ${number} already exists for this account.`);
  }
  const group = await AsteriskRingGroup.findByNumber(tenantId, number);
  if (group) throw new BadRequestError(`${number} is the number of ring group ${group.name}.`);
}

/** A ring group destination: one of the tenant's groups. */
export async function requireTenantRingGroup(tenantId, ringGroupId) {
  const group = ringGroupId ? await AsteriskRingGroup.getById(String(ringGroupId)) : null;
  if (!group || group.tenantId !== tenantId) {
    throw new BadRequestError('Select one of this account\'s ring groups.');
  }
  return group;
}
