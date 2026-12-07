import type { AdminAccount } from '@wisecall/types'

export const emptyAccountForm = {
  name: '',
  billingEmail: '',
  phone: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: '',
  subscriptionTier: 'free',
}

export type AccountFormState = typeof emptyAccountForm

export function toAccountForm(account: AdminAccount): AccountFormState {
  return {
    name: account.name || '',
    billingEmail: account.billingEmail || '',
    phone: account.phone || '',
    addressLine1: account.addressLine1 || '',
    addressLine2: account.addressLine2 || '',
    city: account.city || '',
    state: account.state || '',
    postalCode: account.postalCode || '',
    country: account.country || '',
    subscriptionTier: account.subscriptionTier || 'free',
  }
}
