import { NextResponse } from 'next/server'
import { getApiUser } from '@/lib/auth'
import { sql } from '@/lib/neon'
import { unauthorized, permissionsJson, isDuplicateListName } from '@/lib/gift-privacy'

export async function GET() {
  const user = await getApiUser()
  if (!user) return unauthorized()

  // Get all lists owned by the user
  const lists = await sql`
    SELECT
      l.*,
      COUNT(gi.id) as item_count -- no purchase count: it would tell surprise-list owners what was bought
    FROM lists l
    LEFT JOIN gift_items gi ON l.id = gi.list_id AND NOT gi.archived
    WHERE l.owner_id = ${user.id}
    GROUP BY l.id
    ORDER BY l.created_at ASC
  `

  return NextResponse.json(lists)
}

/** Creates a list with its visibility rules (`permissions`, as PUT /api/lists/[id]/permissions takes them). */
export async function POST(request: Request) {
  const user = await getApiUser()
  if (!user) return unauthorized()

  const { name, description, is_public, permissions } = await request.json()
  if (!name?.trim()) {
    return NextResponse.json({ error: 'List name is required' }, { status: 400 })
  }
  const rules = permissionsJson(permissions)
  if (rules === null) {
    return NextResponse.json({ error: 'Invalid permissions' }, { status: 400 })
  }

  try {
    // One statement, so a list never exists without its rules (it would be visible to everyone)
    const [newList] = await sql`
      WITH new_list AS (
        INSERT INTO lists (name, description, owner_id, is_public)
        VALUES (${name.trim()}, ${description || null}, ${user.id}, ${is_public !== false})
        RETURNING *
      ), rules AS (
        INSERT INTO list_permissions (list_id, user_id, can_view)
        SELECT new_list.id, p.user_id, p.can_view
        FROM new_list, json_to_recordset(${rules}::json) AS p(user_id uuid, can_view boolean)
      )
      SELECT * FROM new_list
    `
    return NextResponse.json(newList, { status: 201 })
  } catch (error) {
    if (isDuplicateListName(error)) {
      return NextResponse.json({ error: 'A list with this name already exists' }, { status: 400 })
    }
    throw error
  }
}
