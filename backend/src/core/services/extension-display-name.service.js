import { Extension } from '../models/Extension.js';

function normalizeText(value) {
  const text = String(value ?? '').trim();
  return text || '';
}

export class ExtensionDisplayNameService {
  static parseAnsweredExtensionFromDstChannel(dstchannel) {
    const text = normalizeText(dstchannel);
    if (!text) return '';
    const match = text.match(/(?:PJSIP|SIP)\/(\d{2,10})(?:-|$)/i);
    return match?.[1] ? String(match[1]).trim() : '';
  }

  static getAssignedUserFullName(assignedUser) {
    const firstName = normalizeText(assignedUser?.firstName);
    const lastName = normalizeText(assignedUser?.lastName);
    return [firstName, lastName].filter(Boolean).join(' ').trim();
  }

  static async listByAccount(accountId) {
    const extensions = await Extension.findByAccount(accountId);
    const map = new Map();

    for (const extension of extensions) {
      const extNumber = normalizeText(extension?.extNumber);
      if (!extNumber) continue;

      map.set(extNumber, {
        extNumber,
        type: extension?.type || 'user',
        displayName: normalizeText(extension?.name),
        assignedUserName: this.getAssignedUserFullName(extension?.assignedUser),
      });
    }

    return map;
  }

  static async listDisplayNamesByAccount(accountId) {
    if (!accountId) return new Map();
    const metaByExtension = await this.listByAccount(accountId);
    const map = new Map();

    for (const [extNumber, meta] of metaByExtension.entries()) {
      map.set(extNumber, normalizeText(meta?.displayName) || null);
    }

    return map;
  }

  static async listExtensionNumbersByAccount(accountId) {
    const displayNameMap = await this.listDisplayNamesByAccount(accountId);
    return Array.from(displayNameMap.keys());
  }

  static resolveCallHistoryAnsweredExtension(sourceMetadata) {
    // Only answered calls have a real answering extension. For unanswered calls
    // the dstchannel/dst is just the last ring-group member that was ringing, so
    // we must not attribute it as the callee.
    const disposition = normalizeText(sourceMetadata?.disposition).toUpperCase();
    if (disposition !== 'ANSWERED') return '';

    const explicit = normalizeText(sourceMetadata?.answered_extension);
    if (explicit) return explicit;

    const parsed = this.parseAnsweredExtensionFromDstChannel(sourceMetadata?.dstchannel);
    if (parsed) return parsed;

    const dst = normalizeText(sourceMetadata?.dst);
    return /^\d+$/.test(dst) ? dst : '';
  }

  static applyCallHistoryDisplayName(sourceMetadata, displayNameByExtension) {
    const next = sourceMetadata && typeof sourceMetadata === 'object'
      ? { ...sourceMetadata }
      : {};

    const answeredExtension = this.resolveCallHistoryAnsweredExtension(next);
    if (!answeredExtension) {
      delete next.answered_extension;
      delete next.answered_name;
      return next;
    }

    next.answered_extension = answeredExtension;
    next.answered_name = displayNameByExtension.has(answeredExtension)
      ? (displayNameByExtension.get(answeredExtension) || null)
      : null;

    return next;
  }

  static resolveProvisionDisplayName({ displayName, assignedUserName, extNumber, type }) {
    const extType = type || 'user';

    if (extType === 'room') return 'Room';
    if (extType === 'user') return normalizeText(assignedUserName) || normalizeText(extNumber);
    return normalizeText(displayName) || normalizeText(extNumber);
  }

  static resolveNextPbxDisplayName({ currentName, previousAssignedUserName, nextAssignedUserName, extNumber, type }) {
    const extType = type || 'user';
    const extensionNumber = normalizeText(extNumber);

    if (extType === 'room') return 'Room';

    if (extType === 'department' || extType === 'common_area') {
      const current = normalizeText(currentName);
      return current || extensionNumber;
    }

    return normalizeText(nextAssignedUserName) || extensionNumber;
  }
}
