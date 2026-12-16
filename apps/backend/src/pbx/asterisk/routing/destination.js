import { isVoicemailDestination } from '@wisecall/types/catalog';
import { internalContext } from '../extensions/extension.generator.js';
import { voicemailGoto } from '../voicemail/voicemail.generator.js';

/**
 * The dialplan application that sends a call to a destination: an extension or ring group by
 * its number in the internal context, an extension's mailbox, or hangup. `number` is the
 * extension or ring group number; without one (its target is gone) the call hangs up.
 */
export function destinationApp(tenant, destType, number) {
  if (destType === 'hangup' || !number) return 'Hangup()';
  if (isVoicemailDestination(destType)) return voicemailGoto(tenant, destType, number);
  return `Goto(${internalContext(tenant)},${number},1)`;
}
