'use client'

import { useEffect, useMemo, useState } from 'react'

type Stage = 'loading' | 'ready' | 'no_token' | 'success'

export default function ResetPasswordPage() {
  const [stage, setStage] = useState<Stage>('loading')
  const [error, setError] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)

  // Self-hosted reset links look like /reset-password?token=<single-use token>.
  const token = useMemo(() => {
    if (typeof window === 'undefined') return ''
    return new URL(window.location.href).searchParams.get('token') || ''
  }, [])

  useEffect(() => {
    setStage(token ? 'ready' : 'no_token')
  }, [token])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!token) {
      setError('This reset link is invalid. Please request a new one.')
      return
    }

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters')
      return
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/v1/public/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password: newPassword }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(json?.error || json?.message || 'This reset link is invalid or has expired.')
        return
      }
      setStage('success')
    } catch (err: any) {
      setError(err?.message || 'Failed to update password')
    } finally {
      setSaving(false)
    }
  }

  if (stage === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="max-w-md w-full space-y-6 p-8 bg-white rounded-lg shadow">
          <h2 className="text-2xl font-bold text-center">Reset password</h2>
          <p className="text-center text-sm text-gray-600">Loading…</p>
        </div>
      </div>
    )
  }

  if (stage === 'no_token') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="max-w-md w-full space-y-6 p-8 bg-white rounded-lg shadow">
          <h2 className="text-2xl font-bold text-center">Reset password</h2>
          <p className="text-center text-sm text-gray-600">
            This page is only available from a valid password reset link.
          </p>
          <a
            href="/forgot-password"
            className="w-full inline-flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500"
          >
            Request a reset link
          </a>
          <div className="text-center">
            <a href="/login" className="text-sm text-indigo-600 hover:text-indigo-900">
              Back to login
            </a>
          </div>
        </div>
      </div>
    )
  }

  if (stage === 'success') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="max-w-md w-full space-y-6 p-8 bg-white rounded-lg shadow">
          <h2 className="text-2xl font-bold text-center">Password updated</h2>
          <div className="bg-blue-50 border border-blue-200 text-blue-800 px-4 py-3 rounded text-sm">
            Your password has been updated. Please sign in with your new password.
          </div>
          <a
            href="/login"
            className="w-full inline-flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500"
          >
            Go to login
          </a>
        </div>
      </div>
    )
  }

  // stage: ready OR error (but still show form; error is displayed)
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="max-w-md w-full space-y-6 p-8 bg-white rounded-lg shadow">
        <div>
          <h2 className="text-3xl font-bold text-center">Set a new password</h2>
          <p className="mt-2 text-center text-sm text-gray-600">
            Choose a new password for your account.
          </p>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
            {error}
          </div>
        )}

        <form className="space-y-6" onSubmit={handleSubmit}>
          <div className="space-y-4">
            <div>
              <label htmlFor="newPassword" className="block text-sm font-medium text-gray-700">
                New password
              </label>
              <input
                id="newPassword"
                name="newPassword"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500"
                autoComplete="new-password"
              />
              <p className="mt-1 text-xs text-gray-500">Must be at least 8 characters</p>
            </div>

            <div>
              <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700">
                Confirm new password
              </label>
              <input
                id="confirmPassword"
                name="confirmPassword"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500"
                autoComplete="new-password"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50"
          >
            {saving ? 'Updating...' : 'Update password'}
          </button>

          <div className="text-center">
            <a href="/login" className="text-sm text-indigo-600 hover:text-indigo-900">
              Back to login
            </a>
          </div>
        </form>
      </div>
    </div>
  )
}

