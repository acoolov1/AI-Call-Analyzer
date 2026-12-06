import type { CSSProperties } from 'react'

const PURPLE = 'var(--app-accent, #4f46e5)'
const AMBER = '#e0a500'
const GRAY = '#c4c3bf'

/**
 * Unified status indicator for the Asterisk server card (top-of-card connectivity checks,
 * server status, firewall, trunks). A small dot — wisecall purple when "on", amber for a
 * partial/degraded "warn" state, grey otherwise — with the full status shown on hover. Pass
 * `label` to also render it inline (used by the top-of-card checks); omit it for a dot-only
 * indicator (server status / firewall / trunks).
 *
 * Use `on` for a simple two-state dot, or `state` ('on' | 'warn' | 'off') when a third
 * (amber) state is needed (e.g. the aggregate Trunks dot). `state` wins when both are set.
 */
export default function StatusDot({
  on,
  state,
  title,
  label,
  style,
}: {
  on?: boolean
  state?: 'on' | 'warn' | 'off'
  title?: string
  label?: string
  style?: CSSProperties
}) {
  const resolved = state ?? (on ? 'on' : 'off')
  const background = resolved === 'on' ? PURPLE : resolved === 'warn' ? AMBER : GRAY
  return (
    <span
      title={title ?? label}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#6b7280', ...style }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: 9999,
          background,
          display: 'inline-block',
          flexShrink: 0,
        }}
      />
      {label ? <span>{label}</span> : null}
    </span>
  )
}
