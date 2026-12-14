'use client'

import { useEffect, useState, type ReactNode } from 'react'

export type NoticeType = 'success' | 'error' | 'info'

export interface NoticeMessage {
  type: NoticeType
  message: string
}

/** A page's passing message (saved, deleted, failed); it clears itself after a few seconds. */
export function useNotice(durationMs = 5000) {
  const [notice, setNotice] = useState<NoticeMessage | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), durationMs)
    return () => clearTimeout(timer)
  }, [notice, durationMs])
  return [notice, setNotice] as const
}

/** A colored message bar: success, error or info. */
export default function Notice({ type, children }: { type: NoticeType; children: ReactNode }) {
  return (
    <div className={`notice ${type}`} role={type === 'error' ? 'alert' : 'status'}>
      {children}
      <style jsx>{`
        .notice {
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13px;
          margin-bottom: 16px;
        }
        .success {
          background: #dbf5e0;
          color: #1a7f37;
          border: 1px solid #a3d9b1;
        }
        .error {
          background: #fce8e6;
          color: #c0362c;
          border: 1px solid #f0b8b4;
        }
        .info {
          background: #e7f0fd;
          color: #1b4b91;
          border: 1px solid #b3cdf5;
        }
      `}</style>
    </div>
  )
}
