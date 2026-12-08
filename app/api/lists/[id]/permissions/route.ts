import { NextResponse } from 'next/server'
import { getApiUser } from '@/lib/auth'
import { sql } from '@/lib/neon'
import { unauthorized, permissionsJson } from '@/lib/gift-privacy'

type Params = { params: Promise<{ id: string }> }

const listNotFound = () => NextResponse.json({ error: 'List not found' }, { status: 404 })

/** The list's stored visibility rules (see ListPermissionInput); the edit dialog reads the mode off them. */
export async function GET(request: Request, { params }: Params) {
  const user = await getApiUser()
  if (!user) return unauthorized()
  const { id } = await params

  const [list] = await sql`SELECT id FROM lists WHERE id = ${id} AND owner_id = ${user.id}`
  if (!list) return listNotFound()

  const permissions = await sql`SELECT user_id, can_view FROM list_permissions WHERE list_id = ${id}`
  return NextResponse.json({ permissions })
}

/** Replaces the list's visibility rules; an empty array makes it visible to everyone. */
export async function PUT(request: Request, { params }: Params) {
  const user = await getApiUser()
  if (!user) return unauthorized()
  const { id } = await params
  const { permissions } = await request.json()
  // Required here: a missing array must not wipe the rules (no rules = visible to everyone)
  const rules = Array.isArray(permissions) ? permissionsJson(permissions) : null
  if (rules === null) {
    return NextResponse.json({ error: 'Invalid permissions' }, { status: 400 })
  }

  const [list] = await sql`SELECT id FROM lists WHERE id = ${id} AND owner_id = ${user.id}`
  if (!list) return listNotFound()

  // One transaction: a failure halfway must not leave the list with no rules (visible to everyone)
  await sql.transaction([
    sql`DELETE FROM list_permissions WHERE list_id = ${id}`,
    sql`
      INSERT INTO list_permissions (list_id, user_id, can_view)
      SELECT ${id}::uuid, p.user_id, p.can_view
      FROM json_to_recordset(${rules}::json) AS p(user_id uuid, can_view boolean)
    `,
  ])

  return NextResponse.json({ success: true })
}
