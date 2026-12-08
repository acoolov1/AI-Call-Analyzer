'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SessionProvider } from 'next-auth/react'
import { useEffect, useState } from 'react'
import { CompanyProvider } from '@/contexts/CompanyContext'

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000, // 1 minute
        refetchOnWindowFocus: false,
      },
    },
  }))

  // The old sidebar "view as" selector kept its choice here; the console uses URLs instead.
  useEffect(() => {
    try {
      window.localStorage.removeItem('wisecall:selectedAccountView')
    } catch {
      // Storage unavailable; nothing to clean up.
    }
  }, [])

  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient}>
        <CompanyProvider>
          {children}
        </CompanyProvider>
      </QueryClientProvider>
    </SessionProvider>
  )
}

