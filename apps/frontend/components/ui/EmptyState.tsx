import type { ReactNode } from 'react'

/** What a list shows when it has nothing in it: a short line plus a hint on what to do next. */
export default function EmptyState({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="empty-state">
      <p className="empty-title">{title}</p>
      {hint && <p className="empty-hint">{hint}</p>}
      <style jsx>{`
        .empty-state {
          text-align: center;
          padding: 48px 0;
        }
        .empty-title {
          margin: 0 0 6px;
          font-size: 14px;
          color: #787774;
        }
        .empty-hint {
          margin: 0;
          font-size: 13px;
          color: #a5a5a0;
        }
      `}</style>
    </div>
  )
}
