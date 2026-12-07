import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange)
  return () => window.removeEventListener('popstate', onChange)
}

/**
 * A URL query parameter for client components on statically rendered pages, where Next's
 * useSearchParams would require a Suspense boundary. `undefined` while rendering on the server
 * and during hydration, then the parameter's value (or null when absent).
 */
export function useSearchParam(name: string): string | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get(name),
    () => undefined
  )
}
