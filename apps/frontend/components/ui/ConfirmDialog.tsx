'use client'

import type { ReactNode } from 'react'
import Modal from './Modal'
import Button from './Button'

/** "Are you sure?" for a destructive action. `pending` disables the confirm button while it runs. */
export default function ConfirmDialog({
  title,
  confirmLabel = 'Delete',
  pendingLabel = 'Deleting...',
  pending = false,
  onConfirm,
  onCancel,
  children,
}: {
  title: string
  confirmLabel?: string
  pendingLabel?: string
  pending?: boolean
  onConfirm: () => void
  onCancel: () => void
  children: ReactNode
}) {
  return (
    <Modal
      title={title}
      size="small"
      onClose={onCancel}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button variant="danger" onClick={onConfirm} disabled={pending}>
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </>
      }
    >
      <p className="message">{children}</p>
      <style jsx>{`
        .message {
          font-size: 14px;
          color: #37352f;
          line-height: 1.6;
          margin: 0;
        }
      `}</style>
    </Modal>
  )
}
