'use client'

import { useEffect, type ReactNode } from 'react'
import Notice from './Notice'

/**
 * A centered dialog over a dimmed page. Clicking outside or pressing Escape calls `onClose`.
 * `error` shows above the content; `actions` (the buttons) sit bottom-right.
 */
export default function Modal({
  title,
  onClose,
  error,
  actions,
  size = 'medium',
  children,
}: {
  title: string
  onClose: () => void
  error?: string | null
  actions: ReactNode
  size?: 'small' | 'medium'
  children: ReactNode
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="overlay" onClick={onClose}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2 className="title">{title}</h2>
        {error && <Notice type="error">{error}</Notice>}
        {children}
        <div className="actions">{actions}</div>
      </div>
      <style jsx>{`
        .overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.4);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }
        .modal {
          background: #fff;
          border-radius: 8px;
          padding: 28px 32px;
          width: 480px;
          max-width: 92vw;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
        }
        .modal.small {
          width: 400px;
        }
        .title {
          font-size: 16px;
          font-weight: 600;
          color: #37352f;
          margin: 0 0 20px;
        }
        .actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 24px;
        }
      `}</style>
    </div>
  )
}
