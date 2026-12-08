import { NextResponse } from 'next/server'
import { sql } from './neon'

/**
 * "Keep Surprise" lists (lists.is_public = false) must never tell the list
 * owner what has been bought or contributed. Hiding it in the UI is not enough:
 * the API response itself has to be scrubbed.
 */
export type GiftRow = Record<string, unknown> & {
  owner_id?: string
  list_owner_id?: string
  is_public?: boolean
}

export function isSurpriseForViewer(row: GiftRow, viewerId: string): boolean {
  const ownerId = row.list_owner_id ?? row.owner_id
  return ownerId === viewerId && row.is_public === false
}

/**
 * Scrub a single row when the viewer owns it on a surprise list. Pass isPublic for rows without
 * it (UPDATE ... RETURNING *); it's added to the row so callers can tell scrubbed from unbought.
 */
export function scrubForViewer<T extends GiftRow>(
  row: T,
  viewerId: string,
  isPublic?: boolean
): T {
  const withVisibility = isPublic === undefined ? row : { ...row, is_public: isPublic }
  return isSurpriseForViewer(withVisibility, viewerId)
    ? { ...withVisibility, purchased_by: null, purchaser_name: null, gift_card_total_purchased: 0 }
    : withVisibility
}

/**
 * SQL condition: `viewer` may see list `l`. Owners see their own lists; a list with "can view" grants
 * is visible only to those people; otherwise everyone sees it except people it is hidden from.
 * `viewer` is a user id, or a column fragment such as sql`u.id`.
 */
export const canView = (viewer: string | ReturnType<typeof sql>) => sql`(
  l.owner_id = ${viewer}
  OR EXISTS (SELECT 1 FROM list_permissions p WHERE p.list_id = l.id AND p.user_id = ${viewer} AND p.can_view)
  OR (
    NOT EXISTS (SELECT 1 FROM list_permissions p WHERE p.list_id = l.id AND p.user_id = ${viewer})
    AND NOT EXISTS (SELECT 1 FROM list_permissions p WHERE p.list_id = l.id AND p.can_view)
  )
)`

/** A request's permissions (ListPermissionInput[] in lib/neon.ts) as JSON for json_to_recordset (missing = none), or null if malformed. */
export function permissionsJson(value: unknown): string | null {
  if (value == null) return '[]'
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const valid = Array.isArray(value) &&
    value.every(p => uuid.test(p?.user_id) && typeof p?.can_view === 'boolean') &&
    new Set(value.map(p => p.user_id.toLowerCase())).size === value.length
  return valid ? JSON.stringify(value) : null
}

/** The database refused a second list with the same name for the same owner. */
export const isDuplicateListName = (error: unknown) =>
  (error as { constraint?: string } | null)?.constraint === 'lists_name_owner_unique'

/** A gift if `viewerId` may see the list it's on, else null. Use it in every route that takes a gift id. */
export async function loadVisibleGift(giftId: string, viewerId: string) {
  const [gift] = await sql`
    SELECT gi.*, l.is_public, l.owner_id AS list_owner_id
    FROM gift_items gi
    JOIN lists l ON gi.list_id = l.id
    WHERE gi.id = ${giftId} AND ${canView(viewerId)}
  `
  return gift ?? null
}

export function unauthorized() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

export function forbidden(message = 'Forbidden') {
  return NextResponse.json({ error: message }, { status: 403 })
}
