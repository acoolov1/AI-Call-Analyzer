import { DESTINATION_TYPES, DESTINATION_TYPE_LABELS, type DestinationType } from '@wisecall/types'
import FormField from '@/components/ui/FormField'

export interface DestinationTarget {
  value: string
  label: string
}

export interface Destination {
  destType: DestinationType | ''
  /** The chosen extension or ring group (`value` of one of its options); '' for hangup. */
  target: string
}

/**
 * Where calls go: a type select (extension, ring group, hangup), then the extension or ring
 * group. Each caller decides what identifies a target (id or dial number) through the
 * options' `value`. `noneLabel` adds an empty "nowhere" choice.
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
  const targets = value.destType === 'extension' ? extensions : value.destType === 'ring_group' ? ringGroups : null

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
        <FormField label={value.destType === 'extension' ? 'Destination Extension' : 'Destination Ring Group'}>
          <select className="text-input" value={value.target} onChange={(e) => onChange({ ...value, target: e.target.value })}>
            <option value="">{value.destType === 'extension' ? 'Select an extension...' : 'Select a ring group...'}</option>
            {targets.map((target) => (
              <option key={target.value} value={target.value}>{target.label}</option>
            ))}
          </select>
        </FormField>
      )}
    </>
  )
}
