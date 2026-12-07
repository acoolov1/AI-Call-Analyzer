import type { ReactNode } from 'react'

/**
 * The app's on/off switch. Renders a native checkbox (role="switch") so it stays keyboard-
 * and screen-reader-accessible. Pass `label` for visible text, or `ariaLabel` when the
 * switch stands alone (e.g. inside a table cell whose header names it).
 */
export default function Toggle({
  checked,
  onChange,
  label,
  ariaLabel,
  disabled = false,
  title,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  ariaLabel?: string
  disabled?: boolean
  title?: string
}) {
  return (
    <label className={`toggle ${disabled ? 'toggle-disabled' : ''}`} title={title}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle-track" aria-hidden="true" />
      {label != null && <span className="toggle-label">{label}</span>}

      <style jsx>{`
        .toggle {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 12px;
          color: #37352f;
          cursor: pointer;
          position: relative;
          vertical-align: middle;
        }
        .toggle-disabled {
          cursor: not-allowed;
        }
        input {
          position: absolute;
          opacity: 0;
          width: 1px;
          height: 1px;
          margin: 0;
          pointer-events: none;
        }
        .toggle-track {
          position: relative;
          width: 40px;
          height: 22px;
          flex: 0 0 40px;
          border-radius: 999px;
          background: #d6d3d1;
          transition: background 0.15s ease;
        }
        .toggle-track::after {
          content: '';
          position: absolute;
          top: 3px;
          left: 3px;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: #fff;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
          transition: transform 0.15s ease;
        }
        input:checked + .toggle-track {
          background: var(--app-accent);
        }
        input:checked + .toggle-track::after {
          transform: translateX(18px);
        }
        input:focus-visible + .toggle-track {
          box-shadow: 0 0 0 3px var(--app-accent-ring);
        }
        input:disabled + .toggle-track {
          opacity: 0.5;
        }
        .toggle-label {
          font-weight: 500;
          white-space: nowrap;
        }
      `}</style>
    </label>
  )
}
