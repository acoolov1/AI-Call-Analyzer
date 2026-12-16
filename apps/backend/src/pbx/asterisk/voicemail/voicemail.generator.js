import { voicemailContext } from '../extensions/extension.generator.js';

/**
 * Voicemail destinations: numbers, inbound routes and ring groups can send a call straight to
 * an extension's mailbox. Emits <tenantDir>/extensions.voicemail.conf, one context that leaves
 * a message in any of the tenant's mailboxes. The first character of the target picks the
 * greeting (a VoiceMail() option), the rest is the mailbox:
 *
 *   [<prefix>voicemail]
 *   exten => _[bsu]X!,1,NoOp(wisecall t1003 voicemail ${EXTEN:1})
 *    same => n,VoiceMail(${EXTEN:1}@<prefix>vm,${EXTEN:0:1})   ; Goto(<prefix>voicemail,u200,1)
 *    same => n,Hangup()
 *
 * Phones can't dial it: no class of service includes the context, it's only a Goto target.
 */

const HEADER = '; Managed by wisecall. Do not edit by hand (regenerated on apply).\n';

/** VoiceMail() option per destination: u/b play that greeting first, s skips straight to the beep. */
const GREETING_OPTIONS = {
  voicemail_unavailable: 'u',
  voicemail_busy: 'b',
  voicemail_beep: 's',
};

function voicemailDestinationContext(tenant) {
  return `${tenant.contextPrefix}voicemail`;
}

/** Dialplan application that leaves a message in `mailbox`, greeting per `destType`. */
export function voicemailGoto(tenant, destType, mailbox) {
  return `Goto(${voicemailDestinationContext(tenant)},${GREETING_OPTIONS[destType]}${mailbox},1)`;
}

function buildVoicemailDestinations(tenant) {
  const options = Object.values(GREETING_OPTIONS).sort().join('');
  let out = `${HEADER}; Voicemail destinations for tenant ${tenant.tenantIdTag}\n`;
  out += `\n[${voicemailDestinationContext(tenant)}]\n`;
  out += `exten => _[${options}]X!,1,NoOp(wisecall ${tenant.tenantIdTag} voicemail \${EXTEN:1})\n`;
  out += ` same => n,VoiceMail(\${EXTEN:1}@${voicemailContext(tenant)},\${EXTEN:0:1})\n`;
  out += ' same => n,Hangup()\n';
  return out;
}

/** The {path, content} voicemail destination file for a tenant. `tenantDir` is the on-server folder. */
export function generateVoicemailFiles(tenant, tenantDir) {
  return [{ path: `${tenantDir}/extensions.voicemail.conf`, content: buildVoicemailDestinations(tenant) }];
}
