import { NextRequest, NextResponse } from 'next/server'
import { verifyMagicLink } from '@/lib/auth'

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token')
  const email = request.nextUrl.searchParams.get('email')
  const signInWith = (error: string) => NextResponse.redirect(new URL(`/auth/signin?error=${error}`, request.url))

  if (!token || !email) return signInWith('invalid-link')

  try {
    if (!(await verifyMagicLink(token, email))) return signInWith('expired-link')
  } catch (error) {
    console.error('Magic link verification failed:', error)
    return signInWith('server-error')
  }
  return NextResponse.redirect(new URL('/', request.url))
}
