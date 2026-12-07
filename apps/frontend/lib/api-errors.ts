import { isAxiosError } from 'axios'

interface ApiErrorBody {
  error?: unknown
  message?: unknown
}

/** Human-readable message for anything thrown by an API call (axios error, Error, or other). */
export function apiErrorMessage(error: unknown, fallback = 'Request failed.'): string {
  const body = isAxiosError<ApiErrorBody>(error) ? error.response?.data : undefined
  const value = body?.error || body?.message || (error instanceof Error ? error.message : undefined)
  if (typeof value === 'string' && value) return value
  if (value && typeof value === 'object' && 'message' in value && typeof value.message === 'string') {
    return value.message
  }
  return fallback
}
