import type { ReactNode } from 'react'

/**
 * A labeled form row. The control goes in `children` (give inputs and selects the global
 * `text-input` class); `hint` explains the field, `warning` flags a side effect of saving.
 * Use `group` when `children` holds several controls (a list editor) rather than one.
 */
export default function FormField({
  label,
  hint,
  warning,
  group = false,
  children,
}: {
  label: string
  group?: boolean
  hint?: ReactNode
  warning?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="field">
      {group ? (
        <div className="label" role="group" aria-label={label}>
          <span className="label-text">{label}</span>
          {children}
        </div>
      ) : (
        <label className="label">
          <span className="label-text">{label}</span>
          {children}
        </label>
      )}
      {hint && <span className="hint">{hint}</span>}
      {warning && <span className="warning">{warning}</span>}
      <style jsx>{`
        .field {
          margin-bottom: 16px;
        }
        .label {
          display: block;
        }
        .label-text {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: #37352f;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .hint,
        .warning {
          display: block;
          font-size: 11px;
          margin-top: 4px;
        }
        .hint {
          color: #a5a5a0;
        }
        .warning {
          color: #b35c00;
        }
      `}</style>
    </div>
  )
}
