"use client"

import { useState, useEffect } from "react"
import type { User, GiftItem, Priority } from "@/lib/neon"

/** Link preview returned by /api/og-data. */
export type OGData = {
  title?: string
  description?: string
  image?: string
  siteName?: string
  price?: string | null
  currency?: string | null
  type?: string
  url?: string
}

/** Body for POST /api/gift-items. */
export type NewGiftItem = {
  name: string
  description?: string
  price?: string
  currency?: string
  link?: string
  image_url?: string
  owner_id: string
  list_id: string
  is_gift_card?: boolean
  is_group_gift?: boolean
  gift_card_target_amount?: number
  og_title?: string
  og_description?: string
  og_image?: string
  og_site_name?: string
  category?: string | null
  priority?: Priority | null
}

/** Body for PUT /api/gift-items (besides the id). */
export type GiftItemUpdate = Partial<Omit<NewGiftItem, 'owner_id'>>

const postJson = (url: string, body: unknown, method = 'POST') =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** A link preview, or null when the page can't be read (the form then just has fewer details). */
export async function fetchOGData(url: string): Promise<OGData | null> {
  try {
    const response = await postJson('/api/og-data', { url })
    return response.ok ? (await response.json()).ogData : null
  } catch (err) {
    console.warn('Failed to fetch OG data for URL:', url, err)
    return null
  }
}

async function getList<T>(url: string, key: string): Promise<T[]> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Failed to fetch ${url}`)
  return (await response.json())[key]
}

const loadAll = () => Promise.all([
  getList<User>('/api/family-members', 'users'),
  getList<GiftItem>('/api/gift-items', 'giftItems'),
])

export function useGiftData() {
  const [users, setUsers] = useState<User[]>([])
  const [giftItems, setGiftItems] = useState<GiftItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // State is only set in promise callbacks, so the effect below never sets it synchronously
  const refetch = () => loadAll()
    .then(([users, giftItems]) => { setUsers(users); setGiftItems(giftItems) })
    .catch(err => setError(err instanceof Error ? err.message : 'Failed to load'))

  /** Merges a gift row the API sent back into the list. */
  const mergeGift = (giftItem: Partial<GiftItem> & { id: string }) =>
    setGiftItems((prev) => prev.map((item) => (item.id === giftItem.id ? { ...item, ...giftItem } : item)))

  /** PUT /api/gift-items; failures throw with the HTTP status (403 = someone else claimed it). */
  const putGift = async (id: string, body: GiftItemUpdate & { purchased_by?: string | null; archived?: boolean }) => {
    const response = await postJson('/api/gift-items', { id, ...body }, 'PUT')
    if (!response.ok) {
      throw Object.assign(new Error('Failed to update gift item'), { status: response.status })
    }
    const { giftItem } = await response.json()
    mergeGift(giftItem)
    return giftItem as GiftItem
  }

  const addGiftItem = async (item: NewGiftItem) => {
    const response = await postJson('/api/gift-items', item)
    if (!response.ok) throw new Error('Failed to add gift item')
    const { giftItem } = await response.json()
    setGiftItems((prev) => [giftItem, ...prev])
    return giftItem as GiftItem
  }

  const removeGiftItem = async (itemId: string) => {
    const response = await fetch(`/api/gift-items?id=${itemId}`, { method: 'DELETE' })
    if (!response.ok) throw new Error('Failed to remove gift item')
    setGiftItems((prev) => prev.filter((item) => item.id !== itemId))
  }

  // The contributor is always the signed-in user (the server takes it from the session)
  const addGiftCardPurchase = async (giftItemId: string, amount: number) => {
    const response = await postJson('/api/gift-card-purchases', { gift_item_id: giftItemId, amount })
    if (!response.ok) throw new Error('Failed to add gift card purchase')
    const { purchase, giftItem } = await response.json()
    mergeGift(giftItem)
    return { purchase, giftItem }
  }

  useEffect(() => {
    refetch().finally(() => setLoading(false))
  }, [])

  return {
    users,
    giftItems,
    loading,
    error,
    addGiftItem,
    updateGiftItem: (itemId: string, updates: GiftItemUpdate) => putGift(itemId, updates),
    removeGiftItem,
    togglePurchaseStatus: (itemId: string, purchasedBy: string | null) => putGift(itemId, { purchased_by: purchasedBy }),
    // Explicit target state: undo calls this from a closure whose items may be stale
    toggleArchiveStatus: (itemId: string, archived: boolean) => putGift(itemId, { archived }),
    addGiftCardPurchase,
    fetchOGData,
    refetch,
  }
}
