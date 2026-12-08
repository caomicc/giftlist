import { NextRequest, NextResponse } from 'next/server'
import { getBrowserSession } from '@/lib/auth'
import { unauthorized } from '@/lib/gift-privacy'
import { sql } from '@/lib/neon'
import bcrypt from 'bcryptjs'

/**
 * Sets your first password (magic-link accounts, from /auth/set-password) or changes it.
 * Changing needs the current one, or any session could take over the account.
 */
export async function POST(request: NextRequest) {
  const session = await getBrowserSession()
  if (!session) return unauthorized()

  const { currentPassword, newPassword } = await request.json()

  if (!newPassword || newPassword.length < 6) {
    return NextResponse.json({ error: 'New password must be at least 6 characters long' }, { status: 400 })
  }

  const [user] = await sql`SELECT password_hash FROM users WHERE id = ${session.user.id}`
  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 })
  }

  if (user.password_hash) {
    if (!currentPassword) {
      return NextResponse.json({ error: 'You already have a password. Change it from your profile.' }, { status: 409 })
    }
    if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
      return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 })
    }
  }

  const newPasswordHash = await bcrypt.hash(newPassword, 12)
  await sql`UPDATE users SET password_hash = ${newPasswordHash} WHERE id = ${session.user.id}`

  return NextResponse.json({ success: true })
}
