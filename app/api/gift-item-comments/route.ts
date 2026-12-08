import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/neon'
import { getApiUser } from '@/lib/auth'
import { unauthorized, loadVisibleGift } from '@/lib/gift-privacy'

const giftNotFound = () => NextResponse.json({ error: 'Gift item not found or access denied' }, { status: 404 })

export async function GET(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const giftItemId = request.nextUrl.searchParams.get('gift_item_id')
  if (!giftItemId) {
    return NextResponse.json({ error: 'gift_item_id is required' }, { status: 400 })
  }

  const giftItem = await loadVisibleGift(giftItemId, currentUser.id)
  if (!giftItem) return giftNotFound()

  // The gift's owner only sees their own comments until the gift is archived,
  // so family can coordinate without spoiling the surprise
  const ownerBeforeArchive = giftItem.owner_id === currentUser.id && !giftItem.archived

  const comments = await sql`
    SELECT c.id, c.gift_item_id, c.user_id, c.content, c.created_at, c.updated_at, u.name as user_name
    FROM gift_item_comments c
    JOIN users u ON c.user_id = u.id
    WHERE c.gift_item_id = ${giftItemId}
    AND (${!ownerBeforeArchive} OR c.user_id = ${currentUser.id})
    ORDER BY c.created_at ASC
  `
  return NextResponse.json({ comments })
}

export async function POST(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const { gift_item_id, content } = await request.json()
  if (!gift_item_id || !content?.trim()) {
    return NextResponse.json({ error: 'gift_item_id and content are required' }, { status: 400 })
  }

  // You can comment on any gift you can see
  if (!(await loadVisibleGift(gift_item_id, currentUser.id))) return giftNotFound()

  const [comment] = await sql`
    INSERT INTO gift_item_comments (gift_item_id, user_id, content)
    VALUES (${gift_item_id}, ${currentUser.id}, ${content.trim()})
    RETURNING *
  `
  return NextResponse.json({ comment: { ...comment, user_name: currentUser.name } })
}

export async function DELETE(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const commentId = request.nextUrl.searchParams.get('id')
  if (!commentId) {
    return NextResponse.json({ error: 'Comment ID is required' }, { status: 400 })
  }

  // Only your own comments
  const deleted = await sql`
    DELETE FROM gift_item_comments
    WHERE id = ${commentId} AND user_id = ${currentUser.id}
    RETURNING id
  `
  if (deleted.length === 0) {
    return NextResponse.json({ error: 'Comment not found or not yours' }, { status: 404 })
  }
  return NextResponse.json({ success: true })
}
