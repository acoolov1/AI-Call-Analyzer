import type { PhoneNumber, PhoneNumberType } from '@wisecall/types'

export const PHONE_NUMBER_TYPE_LABELS: Record<PhoneNumberType, string> = {
  main: 'Main',
  direct: 'Direct',
  fax: 'Fax',
  toll_free: 'Toll-free',
}

/** E.164 for display: "+1 (717) 740-6888" for North American numbers, as stored otherwise. */
export function formatPhoneNumber(e164: string): string {
  const nanp = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164)
  return nanp ? `+1 (${nanp[1]}) ${nanp[2]}-${nanp[3]}` : e164
}

/** "+1 (717) 740-6888 · Front desk", falling back to the type when there is no label. */
export function phoneNumberLabel(number: Pick<PhoneNumber, 'number' | 'label' | 'type'>): string {
  return `${formatPhoneNumber(number.number)} \u00b7 ${number.label || PHONE_NUMBER_TYPE_LABELS[number.type]}`
}

/** Numbers that can be picked as outbound caller ID (fax lines can't). */
export function callerIdNumbers(numbers: PhoneNumber[]): PhoneNumber[] {
  return numbers.filter((n) => n.type !== 'fax')
}
