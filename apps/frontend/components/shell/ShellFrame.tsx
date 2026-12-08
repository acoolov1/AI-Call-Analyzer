'use client'

import type { ReactNode } from 'react'

/** Fixed sidebar on the left, page content on the right. */
export default function ShellFrame({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  return (
    <div className="shell-layout">
      {sidebar}
      <div className="shell-main">{children}</div>
      <style jsx>{`
        .shell-layout {
          display: flex;
          min-height: 100vh;
          background: #ffffff;
        }
        .shell-main {
          margin-left: 280px;
          flex: 1;
          padding: 0;
          width: calc(100% - 280px);
        }
        @media (max-width: 768px) {
          .shell-layout {
            flex-direction: column;
          }
          .shell-main {
            margin-left: 0;
            width: 100%;
          }
        }
      `}</style>
    </div>
  )
}
