import type { ButtonHTMLAttributes } from 'react'

type ButtonVariant = 'primary' | 'ghost' | 'danger'

/** The app's text button: `primary` for the main action, `ghost` for Cancel and the like, `danger` to confirm a delete. */
export default function Button({
  variant = 'primary',
  type = 'button',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <>
      <button type={type} className={`btn btn-${variant} ${className || ''}`} {...props} />
      <style jsx>{`
        .btn {
          padding: 8px 18px;
          border-radius: 7px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          font-family: inherit;
          border: none;
        }
        .btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .btn-primary {
          background: var(--app-accent);
          color: #fff;
        }
        .btn-primary:hover:not(:disabled) {
          background: var(--app-accent-hover);
        }
        .btn-ghost {
          padding: 8px 16px;
          border: 1px solid #d7d5d1;
          background: #fff;
          color: #37352f;
          font-weight: 400;
        }
        .btn-ghost:hover:not(:disabled) {
          background: #f7f6f3;
        }
        .btn-danger {
          background: #c0362c;
          color: #fff;
        }
        .btn-danger:hover:not(:disabled) {
          background: #a22e25;
        }
      `}</style>
    </>
  )
}
