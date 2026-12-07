'use client'

import { signIn } from 'next-auth/react'
import { useEffect, useState } from 'react'
import { useSignupStatus } from '@/hooks/use-signup-settings'
import { hardNavigate } from '@/lib/navigation'

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const { data: signupStatus } = useSignupStatus()

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('confirmed') === '1') {
      setNotice('Your email has been confirmed. You can sign in now.')
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      })

      if (result?.error) {
        setError(result.error === 'CredentialsSignin' 
          ? 'Invalid email or password' 
          : result.error)
      } else if (result?.ok) {
        hardNavigate('/home')
      } else {
        setError('Login failed. Please try again.')
      }
    } catch (err: any) {
      setError(err?.message || 'An error occurred. Please try again.')
      console.error('Login error:', err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="max-w-md w-full space-y-8 p-8 bg-white rounded-lg shadow">
        <div>
          <h2 className="text-3xl font-bold text-center">Sign in</h2>
          <p className="mt-2 text-center text-sm text-gray-600">
            to your WiseCall account
          </p>
        </div>
        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {notice && (
            <div className="bg-blue-50 border border-blue-200 text-blue-800 px-4 py-3 rounded">
              {notice}
            </div>
          )}
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
              {error}
            </div>
          )}
          <div className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-700">
                Email address
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 block w-full px-3 py-2.5 border border-[#e1e0dd] rounded-[7px] text-[14px] text-[#37352f] focus:outline-none focus:border-[var(--app-accent)] focus:shadow-[0_0_0_3px_var(--app-accent-ring)]"
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 block w-full px-3 py-2.5 border border-[#e1e0dd] rounded-[7px] text-[14px] text-[#37352f] focus:outline-none focus:border-[var(--app-accent)] focus:shadow-[0_0_0_3px_var(--app-accent-ring)]"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full flex justify-center py-2 px-4 border border-transparent rounded-[7px] shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign in'}
          </button>
          <div className="text-center">
            <a href="/forgot-password" className="text-sm text-indigo-600 hover:text-indigo-900">
              Forgot password?
            </a>
          </div>
          {signupStatus?.signupsEnabled && (
            <div className="text-center">
              <a href="/signup" className="text-sm text-indigo-600 hover:text-indigo-900">
                Don&apos;t have an account? Sign up
              </a>
            </div>
          )}
        </form>
      </div>
    </div>
  )
}

