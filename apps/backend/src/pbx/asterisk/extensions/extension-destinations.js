import { isVoicemailDestination } from '@wisecall/types/catalog';
import { AsteriskNumber } from '../numbers/number.model.js';
import { AsteriskInboundRoute } from '../routing/inbound-route.model.js';
import { AsteriskRingGroup } from '../ring-groups/ring-group.model.js';
import { BadRequestError } from '../../../utils/errors.ts';

/**
 * An extension or voicemail destination names one of the tenant's extensions; voicemail
 * needs it to have a mailbox. `ext` is the looked-up extension, or null.
 */
export function assertExtensionDestination(tenantId, destType, ext) {
  if (!ext || ext.tenantId !== tenantId) throw new BadRequestError('Select one of this account\'s extensions.');
  if (isVoicemailDestination(destType) && !ext.voicemailEnabled) {
    throw new BadRequestError(`Extension ${ext.extension} has no voicemail. Turn voicemail on for it first.`);
  }
}

/**
 * What sends calls to `ext` as one of `destTypes`: numbers, inbound routes, and ring groups'
 * unanswered calls, as labels for an error message.
 */
export async function extensionCallSources(tenantId, ext, destTypes) {
  const [numbers, inbound, groups] = await Promise.all([
    AsteriskNumber.listRoutedTo(ext.id),
    AsteriskInboundRoute.listByDestination(tenantId, destTypes, ext.extension),
    AsteriskRingGroup.listByNoAnswerExtension(ext.id),
  ]);
  return [
    ...numbers.filter((number) => destTypes.includes(number.destType)).map((number) => number.number),
    ...inbound.map((route) => (route.cid ? `${route.did} (caller ${route.cid})` : route.did)),
    ...groups
      .filter((group) => destTypes.includes(group.noAnswerDestType))
      .map((group) => `ring group ${group.name} (unanswered calls)`),
  ];
}
