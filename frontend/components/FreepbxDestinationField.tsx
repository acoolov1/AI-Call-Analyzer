'use client'

import { DEST_TYPES, type DestType } from '@/lib/freepbx-destination'

interface DestinationOption {
  value: string
  label: string
}

interface FreepbxDestinationFieldProps {
  label?: string
  required?: boolean
  valueLabel?: string
  destType: DestType
  destValue: string
  extensionOptions: DestinationOption[]
  ringGroupOptions: DestinationOption[]
  announcementOptions: DestinationOption[]
  ivrOptions: DestinationOption[]
  onDestTypeChange: (value: DestType) => void
  onDestValueChange: (value: string) => void
}

export default function FreepbxDestinationField({
  label = 'Destination',
  required = false,
  valueLabel = 'Destination Value',
  destType,
  destValue,
  extensionOptions,
  ringGroupOptions,
  announcementOptions,
  ivrOptions,
  onDestTypeChange,
  onDestValueChange,
}: FreepbxDestinationFieldProps) {
  const currentOptions = (
    destType === 'extensions' ? extensionOptions
      : destType === 'ring-groups' ? ringGroupOptions
      : destType === 'announcements' ? announcementOptions
      : destType === 'ivr' ? ivrOptions
      : []
  )

  const currentPlaceholder = (
    destType === 'extensions' ? 'Select extension…'
      : destType === 'ring-groups' ? 'Select ring group…'
      : destType === 'announcements' ? 'Select announcement…'
      : destType === 'ivr' ? 'Select IVR…'
      : 'Select destination type first'
  )

  return (
    <>
      <div className="modal-field">
        <label>{required ? `${label} *` : label}</label>
        <select
          className="text-input"
          value={destType}
          onChange={(e) => onDestTypeChange(e.target.value as DestType)}
        >
          <option value="">Select…</option>
          {DEST_TYPES.map((type) => (
            <option key={type.value} value={type.value}>{type.label}</option>
          ))}
        </select>
      </div>

      <div className="modal-field">
        <label>{valueLabel}</label>
        <select
          className="text-input"
          value={destValue}
          onChange={(e) => onDestValueChange(e.target.value)}
          disabled={!destType}
        >
          <option value="">{currentPlaceholder}</option>
          {currentOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </div>

      <style jsx>{`
        .modal-field {
          margin-bottom: 16px;
        }

        .modal-field label {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }

        .text-input {
          width: 100%;
          border: 1px solid #e9e9e7;
          border-radius: 7px;
          padding: 9px 12px;
          background: #fff;
          font-size: 13px;
          color: #37352f;
          box-sizing: border-box;
          font-family: inherit;
        }

        .text-input:focus {
          outline: none;
          border-color: var(--app-accent);
          box-shadow: 0 0 0 2px var(--app-accent-ring);
        }

        .text-input:disabled {
          background: #f7f6f3;
          color: #a5a5a0;
          cursor: not-allowed;
        }
      `}</style>
    </>
  )
}
