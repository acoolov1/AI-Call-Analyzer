import { cookies } from 'next/headers'
import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'

function getRedirectUri(request: Request) {
  return (
    process.env.GOOGLE_OAUTH_REDIRECT_URI
    || (process.env.NEXTAUTH_URL
      ? new URL('/api/integrations/google/callback', process.env.NEXTAUTH_URL).toString()
      : new URL('/api/integrations/google/callback', request.url).toString())
  )
}

function getPublicAppUrl(request: Request | string) {
  if (process.env.NEXTAUTH_URL) {
    return process.env.NEXTAUTH_URL
  }

  return typeof request === 'string' ? request : request.url
}

function buildSettingsRedirect(request: Request | string, params: Record<string, string>) {
  const baseUrl = getPublicAppUrl(request)
  const url = new URL('/settings/email', baseUrl)
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.set(key, value)
  })
  return url
}

async function parseJson(response: Response) {
  const text = await response.text()

  if (!text) {
    return {}
  }

  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

function clearStateCookie(response: NextResponse) {
  response.cookies.set('google_oauth_state', '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 0,
    path: '/',
  })
}

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.accessToken) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      buildSettingsRedirect(request, { error: 'missing_google_oauth_config' })
    )
  }

  const state = request.nextUrl.searchParams.get('state')
  const code = request.nextUrl.searchParams.get('code')
  const oauthError = request.nextUrl.searchParams.get('error')
  const cookieStore = await cookies()
  const expectedState = cookieStore.get('google_oauth_state')?.value

  if (oauthError) {
    const response = NextResponse.redirect(
      buildSettingsRedirect(request, { error: oauthError })
    )
    clearStateCookie(response)
    return response
  }

  if (!code || !state || !expectedState || state !== expectedState) {
    const response = NextResponse.redirect(
      buildSettingsRedirect(request, { error: 'invalid_google_oauth_state' })
    )
    clearStateCookie(response)
    return response
  }

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: getRedirectUri(request),
      }).toString(),
    })

    const tokenPayload = await parseJson(tokenResponse)
    if (!tokenResponse.ok || !tokenPayload.access_token) {
      const response = NextResponse.redirect(
        buildSettingsRedirect(request, {
          error: String(
            tokenPayload?.error_description
            || tokenPayload?.error
            || 'google_token_exchange_failed'
          ),
        })
      )
      clearStateCookie(response)
      return response
    }

    const userinfoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${tokenPayload.access_token}`,
      },
    })

    const userinfoPayload = await parseJson(userinfoResponse)
    const emailAddress = typeof userinfoPayload?.email === 'string' ? userinfoPayload.email : ''

    if (!userinfoResponse.ok || !emailAddress) {
      const response = NextResponse.redirect(
        buildSettingsRedirect(request, { error: 'google_userinfo_failed' })
      )
      clearStateCookie(response)
      return response
    }

    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'
    const connectResponse = await fetch(`${apiBaseUrl}/api/v1/integrations/email/connect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        emailAddress,
        refreshToken: tokenPayload.refresh_token || null,
        scopes: tokenPayload.scope || '',
      }),
    })

    const connectPayload = await parseJson(connectResponse)
    if (!connectResponse.ok) {
      const backendError =
        connectPayload?.error
        || connectPayload?.message
        || 'email_connect_failed'

      const response = NextResponse.redirect(
        buildSettingsRedirect(request, { error: String(backendError) })
      )
      clearStateCookie(response)
      return response
    }

    const response = NextResponse.redirect(
      buildSettingsRedirect(request, { connected: '1' })
    )
    clearStateCookie(response)
    return response
  } catch {
    const response = NextResponse.redirect(
      buildSettingsRedirect(request, { error: 'google_callback_failed' })
    )
    clearStateCookie(response)
    return response
  }
}
