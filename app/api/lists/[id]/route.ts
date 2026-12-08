import { NextResponse } from 'next/server'
import { getApiUser } from '@/lib/auth'
import { sql } from '@/lib/neon'
import { unauthorized, isDuplicateListName } from '@/lib/gift-privacy'

type Params = { params: Promise<{ id: string }> }

const listNotFound = () => NextResponse.json({ error: 'List not found' }, { status: 404 })

export async function GET(request: Request, { params }: Params) {
  const user = await getApiUser()
  if (!user) return unauthorized()
  const { id } = await params

  const [list] = await sql`SELECT * FROM lists WHERE id = ${id} AND owner_id = ${user.id}`
  return list ? NextResponse.json(list) : listNotFound()
}

export async function PUT(request: Request, { params }: Params) {
  const user = await getApiUser()
  if (!user) return unauthorized()
  const { id } = await params
  const { name, description, is_public } = await request.json()

  if (!name?.trim()) {
    return NextResponse.json({ error: 'List name is required' }, { status: 400 })
  }

  try {
    const [updatedList] = await sql`
      UPDATE lists
      SET
        name = ${name.trim()},
        description = ${description || null},
        is_public = ${is_public !== false},
        updated_at = NOW()
      WHERE id = ${id} AND owner_id = ${user.id}
      RETURNING *
    `
    return updatedList ? NextResponse.json(updatedList) : listNotFound()
  } catch (error) {
    if (isDuplicateListName(error)) {
      return NextResponse.json({ error: 'A list with this name already exists' }, { status: 400 })
    }
    throw error
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const user = await getApiUser()
  if (!user) return unauthorized()
  const { id } = await params

  // Deleting a list deletes its gifts (ON DELETE CASCADE), so only empty lists may go
  const [listInfo] = await sql`
    SELECT l.id, COUNT(gi.id) as item_count
    FROM lists l
    LEFT JOIN gift_items gi ON l.id = gi.list_id
    WHERE l.id = ${id} AND l.owner_id = ${user.id}
    GROUP BY l.id
  `
  if (!listInfo) return listNotFound()

  if (Number(listInfo.item_count) > 0) {
    return NextResponse.json({
      error: 'Cannot delete list with items. Please move or delete all items first.'
    }, { status: 400 })
  }

  await sql`DELETE FROM lists WHERE id = ${id} AND owner_id = ${user.id}`
  return NextResponse.json({ success: true })
}
