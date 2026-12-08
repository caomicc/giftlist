import { neon, neonConfig } from '@neondatabase/serverless'
import { localFetchEndpoint } from './local-db'

function createSQL() {
  if (!process.env.NEON_DATABASE_URL) {
    throw new Error('NEON_DATABASE_URL is not set')
  }
  // Local database (docker compose, see db/local.env): route the HTTP driver to the Neon proxy.
  const localEndpoint = localFetchEndpoint(process.env.NEON_DATABASE_URL)
  if (localEndpoint) neonConfig.fetchEndpoint = localEndpoint
  return neon(process.env.NEON_DATABASE_URL)
}

// Export sql connection - will only be used server-side
export const sql = createSQL()

export type User = {
  id: string
  name: string
  email: string
  created_at: string
  preferred_locale?: string
}

/** A family member as the UI passes them around. */
export type Member = Pick<User, 'id' | 'name' | 'email'>

export type List = {
  id: string
  name: string
  description: string | null
  owner_id: string
  is_public: boolean
  created_at: string
  updated_at: string
}

/** One of your own lists, as GET /api/lists returns it. */
export type UserList = List & { item_count?: number }

/**
 * A list's visibility rules as stored: only the exceptions. All `can_view: false` = hidden from those
 * people; any `can_view: true` = visible only to those people (see canView in gift-privacy.ts); none = visible to all.
 */
export type ListPermissionInput = { user_id: string; can_view: boolean }

export type Priority = 'high' | 'medium' | 'low'

export type GiftItem = {
  id: string
  name: string
  description: string | null
  price: string | null
  currency: string
  link: string | null
  image_url: string | null
  owner_id: string
  purchased_by: string | null
  list_id: string
  is_gift_card: boolean
  is_group_gift: boolean
  gift_card_target_amount: number | null
  gift_card_total_purchased: number
  og_title: string | null
  og_description: string | null
  og_image: string | null
  og_site_name: string | null
  archived: boolean
  created_at: string
  updated_at: string // bumped by claims too: never show it, use edited_at
  edited_at: string | null // last owner edit of the details
  category: string | null
  priority: Priority | null
  // Joined from lists/users by GET /api/gift-items
  is_public?: boolean
  list_name?: string
  list_owner_id?: string
  owner_name?: string
  purchaser_name?: string | null
}

export type GiftCardPurchase = {
  id: string
  gift_item_id: string
  purchaser_id: string
  amount: number
  created_at: string
}

export type GiftInterest = {
  id: string
  gift_item_id: string
  user_id: string
  created_at: string
}

export type GiftItemComment = {
  id: string
  gift_item_id: string
  user_id: string
  content: string
  created_at: string
  updated_at: string
  // Joined fields
  user_name?: string
}

export type GiftSuggestion = {
  id: string
  suggested_by_id: string
  target_user_id: string
  name: string
  description: string | null
  price: string | null
  currency: string
  link: string | null
  image_url: string | null
  is_anonymous: boolean
  status: 'pending' | 'approved' | 'denied'
  denial_reason: string | null
  og_title: string | null
  og_description: string | null
  og_image: string | null
  og_site_name: string | null
  created_at: string
  updated_at: string
  // Joined fields
  suggested_by_name?: string
  target_user_name?: string
}
