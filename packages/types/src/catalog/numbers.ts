import type { AsteriskExtensionType } from './extensions.ts'

export const PHONE_NUMBER_TYPES = ['main', 'shared', 'direct', 'fax', 'toll_free'] as const

export type PhoneNumberType = (typeof PHONE_NUMBER_TYPES)[number]

export const PHONE_NUMBER_TYPE_LABELS: Record<PhoneNumberType, string> = {
  main: 'Main',
  shared: 'Shared',
  direct: 'Direct',
  fax: 'Fax',
  toll_free: 'Toll-free',
}

/** Types that belong to one extension (and are its caller ID); the rest route like inbound routes. */
export const OWNED_PHONE_NUMBER_TYPES = ['direct', 'fax'] as const satisfies readonly PhoneNumberType[]

export function isPhoneNumberType(value: unknown): value is PhoneNumberType {
  return (PHONE_NUMBER_TYPES as readonly unknown[]).includes(value)
}

export function isOwnedPhoneNumberType(value: unknown): boolean {
  return (OWNED_PHONE_NUMBER_TYPES as readonly unknown[]).includes(value)
}

/** Fax numbers ring fax extensions only, and fax extensions take only fax numbers. */
export function numberFitsExtension(numberType: PhoneNumberType, extensionType: AsteriskExtensionType): boolean {
  return (numberType === 'fax') === (extensionType === 'fax')
}

/** The owned number type an extension of this type carries. */
export function ownedNumberType(extensionType: AsteriskExtensionType): PhoneNumberType {
  return extensionType === 'fax' ? 'fax' : 'direct'
}
