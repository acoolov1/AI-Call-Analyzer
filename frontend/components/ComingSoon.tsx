'use client'

import DashboardLayout from '@/components/DashboardLayout'

/**
 * Placeholder for sections that are provisioned in the navigation and permissions model
 * but whose UI is still being built. Keeps the route live so menu items and permission
 * toggles stay wired while the feature is developed.
 */
export default function ComingSoon({ title, description }: { title: string; description?: string }) {
  return (
    <DashboardLayout>
      <div className="coming-soon">
        <h1 className="cs-title">{title}</h1>
        <p className="cs-text">{description || 'This section is coming soon.'}</p>
        <style jsx>{`
          .coming-soon {
            width: 100%;
            padding: 48px 32px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            min-height: 60vh;
            text-align: center;
          }
          .cs-title {
            font-size: 18px;
            font-weight: 600;
            color: #2f2f2f;
            margin-bottom: 10px;
            letter-spacing: -0.2px;
          }
          .cs-text {
            color: #787774;
            font-size: 14px;
            max-width: 440px;
            line-height: 1.6;
          }
        `}</style>
      </div>
    </DashboardLayout>
  )
}
