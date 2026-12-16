import {
  DESTINATION_TYPES,
  DESTINATION_TYPE_LABELS,
  isExtensionDestination,
  isVoicemailDestination,
  type DestinationType,
} from '@wisecall/types'
import FormField from '@/components/ui/FormField'

export interface DestinationTarget {
  value: string
  label: string
  /** Extensions only: has voicemail, so it can be a voicemail destination. */
  hasMailbox?: boolean
}

export interface Destination {
  destType: DestinationType | ''
  /** The chosen extension or ring group (`value` of one of its options); '' for hangup. */
  target: string
}

/**
 * Where calls go: a type select (extension, voicemail, ring group, hangup), then the
 * extension, mailbox or ring group. Each caller decides what identifies a target (id or dial
 * number) through the options' `value`. `noneLabel` adds an empty "nowhere" choice.
 */
export default function DestinationPicker({
  label,
  value,
  onChange,
  extensions,
  ringGroups,
  noneLabel,
  hint,
}: {
  label: string
  value: Destination
  onChange: (value: Destination) => void
  extensions: DestinationTarget[]
  ringGroups: DestinationTarget[]
  noneLabel?: string
  hint?: string
}) {
  const voicemail = isVoicemailDestination(value.destType)
  const targets = voicemail ? extensions.filter((ext) => ext.hasMailbox)
    : isExtensionDestination(value.destType) ? extensions
      : value.destType === 'ring_group' ? ringGroups
        : null
  const kind = voicemail ? 'Mailbox' : value.destType === 'ring_group' ? 'Ring Group' : 'Extension'
  const placeholder = voicemail ? 'Select a mailbox...' : value.destType === 'ring_group' ? 'Select a ring group...' : 'Select an extension...'

  return (
    <>
      <FormField label={label} hint={hint}>
        <select
          className="text-input"
          value={value.destType}
          onChange={(e) => onChange({ destType: e.target.value as Destination['destType'], target: '' })}
        >
          {noneLabel && <option value="">{noneLabel}</option>}
          {DESTINATION_TYPES.map((type) => (
            <option key={type} value={type}>{DESTINATION_TYPE_LABELS[type]}</option>
          ))}
        </select>
      </FormField>
      {targets && (
        <FormField
          label={`Destination ${kind}`}
          hint={voicemail && !targets.length ? 'No extension has voicemail yet. Turn it on for an extension first.' : undefined}
        >
          <select className="text-input" value={value.target} onChange={(e) => onChange({ ...value, target: e.target.value })}>
            <option value="">{placeholder}</option>
            {targets.map((target) => (
              <option key={target.value} value={target.value}>{target.label}</option>
            ))}
          </select>
        </FormField>
      )}
    </>
  )
}
