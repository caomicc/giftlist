import { NextRequest, NextResponse } from 'next/server'
import { getBrowserSession } from '@/lib/auth'
import { unauthorized } from '@/lib/gift-privacy'
import { sql } from '@/lib/neon'
import bcrypt from 'bcryptjs'

const alreadySet = () =>
  NextResponse.json({ error: 'You already have a password; changing it needs the current one.' }, { status: 409 })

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
      return alreadySet()
    }
    if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
      return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 })
    }
  }

  const newPasswordHash = await bcrypt.hash(newPassword, 12)
  // Only if the hash is still the one checked above: of two first passwords sent at once, one wins
  const updated = await sql`
    UPDATE users SET password_hash = ${newPasswordHash}
    WHERE id = ${session.user.id} AND password_hash IS NOT DISTINCT FROM ${user.password_hash}
    RETURNING id
  `
  if (updated.length === 0) return alreadySet()

  return NextResponse.json({ success: true })
}
