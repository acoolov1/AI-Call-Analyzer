'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SessionProvider } from 'next-auth/react'
import { useEffect, useState } from 'react'

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000, // 1 minute
        refetchOnWindowFocus: false,
      },
    },
  }))

  // Account choices used to live in localStorage (shared by all tabs); they're per tab now.
  useEffect(() => {
    try {
      window.localStorage.removeItem('wisecall:selectedAccountView')
      window.localStorage.removeItem('wisecall:selectedCompanyAccount')
    } catch {
      // Storage unavailable; nothing to clean up.
    }
  }, [])

  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </SessionProvider>
  )
}

