import type { ButtonHTMLAttributes } from 'react'

/**
 * A square icon-only button, as in table action cells. `title` is required: it is the
 * tooltip and the accessible name. `danger` turns the hover red (delete actions).
 */
export default function IconButton({
  title,
  danger = false,
  type = 'button',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string; danger?: boolean }) {
  return (
    <>
      <button type={type} title={title} aria-label={title} className={`icon-btn ${danger ? 'danger' : ''} ${className || ''}`} {...props} />
      <style jsx>{`
        .icon-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          border-radius: 7px;
          border: none;
          background: none;
          color: #5f5e59;
          cursor: pointer;
          transition: background 0.15s, color 0.15s;
        }
        .icon-btn:hover:not(:disabled) {
          background: var(--app-accent-soft-bg);
          color: var(--app-accent);
        }
        .icon-btn.danger:hover:not(:disabled) {
          background: #fce8e6;
          color: #c0362c;
        }
        .icon-btn:disabled {
          opacity: 0.35;
          cursor: not-allowed;
        }
      `}</style>
    </>
  )
}
