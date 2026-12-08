import { NextRequest, NextResponse } from 'next/server'
import { getApiUser } from '@/lib/auth'
import { unauthorized } from '@/lib/gift-privacy'
import { sql } from '@/lib/neon'

// GET - Get user profile
export async function GET() {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const [user] = await sql`
    SELECT id, email, name, created_at, password_hash IS NOT NULL AS "hasPassword", digest_opt_in AS "digestOptIn"
    FROM users WHERE id = ${currentUser.id}
  `
  return user ? NextResponse.json(user) : NextResponse.json({ error: 'User not found' }, { status: 404 })
}

// PUT - Update user profile: name and/or digestOptIn, whichever is sent
export async function PUT(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const { name, digestOptIn } = await request.json()

  if (name !== undefined && (typeof name !== 'string' || name.trim().length === 0)) {
    return NextResponse.json({ error: 'Name is required' }, { status: 400 })
  }
  if (digestOptIn !== undefined && typeof digestOptIn !== 'boolean') {
    return NextResponse.json({ error: 'digestOptIn must be true or false' }, { status: 400 })
  }

  const [user] = await sql`
    UPDATE users
    SET name = COALESCE(${name?.trim() ?? null}, name),
        digest_opt_in = COALESCE(${digestOptIn ?? null}, digest_opt_in)
    WHERE id = ${currentUser.id}
    RETURNING id, email, name, created_at, password_hash IS NOT NULL AS "hasPassword", digest_opt_in AS "digestOptIn"
  `
  return user ? NextResponse.json(user) : NextResponse.json({ error: 'User not found' }, { status: 404 })
}
