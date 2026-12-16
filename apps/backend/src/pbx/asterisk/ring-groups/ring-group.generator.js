import { isExtensionDestination } from '@wisecall/types/catalog';
import { dialTargets, internalContext } from '../extensions/extension.generator.js';
import { destinationApp } from '../routing/destination.js';

/**
 * Dialplan generator for ring groups. Emits <tenantDir>/extensions.ringgroups.conf, merged by
 * Asterisk into the tenant's internal context, so a group's number is dialed like an
 * extension and inbound routes reach it with the same Goto.
 *
 *   [<prefix>internal]
 *   exten => 600,1,NoOp(wisecall t1003 ring group 600)
 *    same => n,Set(CALLERID(name)=Sales: ${CALLERID(name)})   ; caller ID prefix, if set
 *    same => n,Dial(PJSIP/t1003-200&PJSIP/t1003-201,20)        ; Ring all: one Dial
 *    same => n(noanswer),Goto(<prefix>internal,<ext or group>,1) ; or a mailbox, or Hangup()
 *
 * Hunt dials one member at a time, each for the ring time. A member is every phone of its
 * extension, as when the extension is dialed directly (its voicemail never answers a group
 * call). Skip busy leaves out members with a phone already on a call (DEVICE_STATE).
 */

const HEADER = '; Managed by wisecall. Do not edit by hand (regenerated on apply).\n';
const DIAL_VAR = 'RG_DIAL';
const BUSY_STATES = '(^|,)(INUSE|BUSY|ONHOLD|RINGINUSE)(,|$)';

/** Dialplan expression: true when any of the member's phones is on a call. */
function busy(targets) {
  const states = targets.map((target) => `\${DEVICE_STATE(${target})}`).join(',');
  return `\${REGEX("${BUSY_STATES}" ${states})}`;
}

/** One dialplan priority: `same => n[(label)],<app>`. */
function step(app, label = null) {
  return { app, label };
}

function ringAllSteps(group, members) {
  if (!group.skipBusy) return [step(`Dial(${members.flat().join('&')},${group.ringTime})`)];
  return [
    step(`Set(${DIAL_VAR}=)`),
    ...members.map((targets) => step(`ExecIf($[${busy(targets)}=0]?Set(${DIAL_VAR}=\${${DIAL_VAR}}&${targets.join('&')}))`)),
    step(`GotoIf($["\${${DIAL_VAR}}"=""]?noanswer)`),
    step(`Dial(\${${DIAL_VAR}:1},${group.ringTime})`),
  ];
}

function huntSteps(group, members) {
  return members.flatMap((targets, i) => {
    const dial = step(`Dial(${targets.join('&')},${group.ringTime})`);
    if (!group.skipBusy) return [dial];
    const next = i + 1 < members.length ? `member${i + 2}` : 'noanswer';
    return [step(`GotoIf($[${busy(targets)}]?${next})`, `member${i + 1}`), dial];
  });
}

/**
 * groups: tenant ring groups (with ordered memberIds); exts: the tenant's extensions, for
 * members' phones and the numbers unanswered calls go to.
 */
function buildRingGroups(tenant, groups, exts) {
  const internal = internalContext(tenant);
  const extById = new Map(exts.map((e) => [e.id, e]));
  const groupNumberById = new Map(groups.map((g) => [g.id, g.number]));

  let out = `${HEADER}; Ring groups for tenant ${tenant.tenantIdTag}\n`;
  out += `\n[${internal}]\n`;
  if (!groups.length) out += '; (no ring groups)\n';

  for (const group of groups) {
    const members = group.memberIds
      .map((id) => extById.get(id))
      .filter(Boolean)
      .map(dialTargets)
      .filter((targets) => targets.length);
    const noAnswerNumber = isExtensionDestination(group.noAnswerDestType) ? extById.get(group.noAnswerExtensionId)?.extension
      : group.noAnswerDestType === 'ring_group' ? groupNumberById.get(group.noAnswerRingGroupId)
        : null;

    const steps = [];
    if (group.cidPrefix) steps.push(step(`Set(CALLERID(name)=${group.cidPrefix} \${CALLERID(name)})`));
    if (members.length) {
      steps.push(...(group.strategy === 'hunt' ? huntSteps(group, members) : ringAllSteps(group, members)));
    }
    steps.push(step(destinationApp(tenant, group.noAnswerDestType, noAnswerNumber), 'noanswer'));

    out += `\nexten => ${group.number},1,NoOp(wisecall ${tenant.tenantIdTag} ring group ${group.number})\n`;
    for (const { app, label } of steps) out += ` same => n${label ? `(${label})` : ''},${app}\n`;
  }
  return out;
}

/** The {path, content} ring group file for a tenant. `tenantDir` is the on-server folder. */
export function generateRingGroupFiles(tenant, groups, exts, tenantDir) {
  return [{ path: `${tenantDir}/extensions.ringgroups.conf`, content: buildRingGroups(tenant, groups, exts) }];
}
