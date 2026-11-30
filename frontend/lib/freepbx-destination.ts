export const DEST_TYPES = [
  { value: 'extensions', label: 'Extensions' },
  { value: 'ring-groups', label: 'Ring Groups' },
  { value: 'announcements', label: 'Announcements' },
  { value: 'ivr', label: 'IVR' },
] as const

export type DestType = typeof DEST_TYPES[number]['value'] | ''
export interface DestinationOption {
  value: string
  label: string
}
export interface DestinationOptionMap {
  extensionOptions: DestinationOption[]
  ringGroupOptions: DestinationOption[]
  announcementOptions: DestinationOption[]
  ivrOptions: DestinationOption[]
}

export function buildDestinationString(destType: DestType, destValue: string): string {
  if (destType === 'extensions' && destValue) return `from-did-direct,${destValue},1`
  if (destType === 'ring-groups' && destValue) return `ext-group,${destValue},1`
  if (destType === 'announcements' && destValue) return `app-announcement-${destValue},s,1`
  if (destType === 'ivr' && destValue) return `ivr-${destValue},s,1`
  return ''
}

export function parseDestinationValue(dest: string): { destType: DestType; destValue: string } {
  if (!dest) return { destType: '', destValue: '' }

  const extTokenMatch = dest.match(/^from-did-direct,([^,]+),1$/)
  if (extTokenMatch) return { destType: 'extensions', destValue: extTokenMatch[1] }

  const ringGroupTokenMatch = dest.match(/^ext-group,([^,]+),1$/)
  if (ringGroupTokenMatch) return { destType: 'ring-groups', destValue: ringGroupTokenMatch[1] }

  const announcementTokenMatch = dest.match(/^app-announcement-([^,]+),s,1$/)
  if (announcementTokenMatch) return { destType: 'announcements', destValue: announcementTokenMatch[1] }

  const ivrTokenMatch = dest.match(/^ivr-([^,]+),s,1$/)
  if (ivrTokenMatch) return { destType: 'ivr', destValue: ivrTokenMatch[1] }

  const extMatch = dest.match(/^Extensions:\s*(\d+)/)
  if (extMatch) return { destType: 'extensions', destValue: extMatch[1] }

  const rgMatch = dest.match(/^Ring Groups?:\s*(\d+)/)
  if (rgMatch) return { destType: 'ring-groups', destValue: rgMatch[1] }

  const annMatch = dest.match(/^Announcements?:\s*(\d+)/)
  if (annMatch) return { destType: 'announcements', destValue: annMatch[1] }

  const ivrMatch = dest.match(/^IVR:\s*(.+)/)
  if (ivrMatch) return { destType: 'ivr', destValue: ivrMatch[1].trim() }

  return { destType: '', destValue: '' }
}

export function resolveDestinationLabel(
  dest: string,
  {
    extensionOptions,
    ringGroupOptions,
    announcementOptions,
    ivrOptions,
  }: DestinationOptionMap
): string {
  const raw = String(dest || '').trim()
  if (!raw) return ''

  const { destType, destValue } = parseDestinationValue(raw)
  if (!destType || !destValue) {
    return raw
  }

  const options =
    destType === 'extensions'
      ? extensionOptions
      : destType === 'ring-groups'
        ? ringGroupOptions
        : destType === 'announcements'
          ? announcementOptions
          : ivrOptions

  const match = options.find((option) => String(option.value) === String(destValue))
  return match?.label || raw
}
