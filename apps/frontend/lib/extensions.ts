import type { AsteriskExtension, AsteriskExtensionType } from '@wisecall/types'

export const EXTENSION_TYPE_LABELS: Record<AsteriskExtensionType, string> = {
  user: 'User',
  department: 'Department',
  common_area: 'Common Area',
  room: 'Room',
  fax: 'Fax',
}

/** "200 · Inna Akulov" */
export function extensionLabel(ext: Pick<AsteriskExtension, 'extension' | 'displayName'>): string {
  return ext.displayName ? `${ext.extension} \u00b7 ${ext.displayName}` : ext.extension
}

export function sortByExtension<T extends Pick<AsteriskExtension, 'extension'>>(list: T[]): T[] {
  return [...list].sort((a, b) => a.extension.localeCompare(b.extension, undefined, { numeric: true }))
}
