import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/neon'
import { getApiUser } from '@/lib/auth'
import { unauthorized, loadVisibleGift, isSurpriseForViewer } from '@/lib/gift-privacy'

const giftNotFound = () => NextResponse.json({ error: 'Gift item not found' }, { status: 404 })

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const giftItemId = searchParams.get('gift_item_id')

  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  if (!giftItemId) {
    return NextResponse.json(
      { error: 'Gift item ID is required' },
      { status: 400 }
    )
  }

  const gift = await loadVisibleGift(giftItemId, currentUser.id)
  if (!gift) return giftNotFound()

  // The owner of a "Keep Surprise" list never learns who is going in on a gift
  if (isSurpriseForViewer(gift, currentUser.id)) {
    return NextResponse.json({ interests: [] })
  }

  // Get all users interested in this gift item
  const interests = await sql`
    SELECT 
      gi.id,
      gi.gift_item_id,
      gi.user_id,
      gi.created_at,
      u.name as user_name,
      u.email as user_email
    FROM gift_interest gi
    JOIN users u ON gi.user_id = u.id::text
    WHERE gi.gift_item_id = ${giftItemId}
    ORDER BY gi.created_at ASC
  `

  return NextResponse.json({ interests })
}

// Interest is always the signed-in user's own (a user_id in the request is ignored)
export async function POST(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const { gift_item_id } = await request.json()
  if (!gift_item_id) {
    return NextResponse.json({ error: 'Gift item ID is required' }, { status: 400 })
  }

  if (!(await loadVisibleGift(gift_item_id, currentUser.id))) return giftNotFound()

  const [interest] = await sql`
    INSERT INTO gift_interest (gift_item_id, user_id)
    VALUES (${gift_item_id}, ${currentUser.id})
    ON CONFLICT (gift_item_id, user_id) DO NOTHING
    RETURNING *
  `
  if (!interest) {
    return NextResponse.json({ error: 'You have already expressed interest in this gift' }, { status: 400 })
  }

  return NextResponse.json({
    interest: { ...interest, user_name: currentUser.name, user_email: currentUser.email }
  })
}

export async function DELETE(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  const giftItemId = request.nextUrl.searchParams.get('gift_item_id')
  if (!giftItemId) {
    return NextResponse.json({ error: 'Gift item ID is required' }, { status: 400 })
  }

  await sql`
    DELETE FROM gift_interest
    WHERE gift_item_id = ${giftItemId} AND user_id = ${currentUser.id}
  `
  return NextResponse.json({ success: true })
}
