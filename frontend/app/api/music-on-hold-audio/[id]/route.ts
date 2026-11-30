import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getServerSession(authOptions)

    if (!session?.accessToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'
    const userId = request.nextUrl.searchParams.get('userId')
    const accountId = request.nextUrl.searchParams.get('accountId')
    const fileName = request.nextUrl.searchParams.get('file')

    if (!fileName) {
      return NextResponse.json({ error: 'Missing file name' }, { status: 400 })
    }

    const qs = new URLSearchParams()
    qs.set('file', fileName)
    if (userId) qs.set('userId', userId)
    if (accountId) qs.set('accountId', accountId)

    const audioUrl = `${apiUrl}/api/v1/integrations/freepbx/moh/${encodeURIComponent(params.id)}/audio?${qs.toString()}`
    const range = request.headers.get('range')
    const response = await fetch(audioUrl, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        ...(range ? { Range: range } : {}),
      },
    })

    if (!response.ok) {
      return NextResponse.json(
        { error: 'Failed to fetch music on hold audio' },
        { status: response.status }
      )
    }

    const headers = new Headers()
    const passthrough = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'content-disposition',
    ]
    passthrough.forEach((key) => {
      const value = response.headers.get(key)
      if (value) headers.set(key, value)
    })

    return new NextResponse(response.body, {
      status: response.status,
      headers,
    })
  } catch (error) {
    console.error('Error proxying music on hold audio:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
