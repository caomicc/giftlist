import { randomUUID } from 'crypto'
import type { APIRequestContext } from '@playwright/test'
import { test, expect, SEED } from './fixtures'
import { sql, apiAs, throwawayUser } from './db'

// Server-side access rules, checked through the API (the UI hides these paths, the API must refuse them).

test('a magic-link user can set a first password, but not replace one', async () => {
  const { id, email } = SEED.morgan
  const api = await apiAs(id)
  try {
    expect((await api.post('/api/user/change-password', { data: { newPassword: 'first-pass1' } })).status()).toBe(200)
    expect((await api.post('/api/auth/signin-password', { data: { email, password: 'first-pass1' } })).status()).toBe(200)

    // Without the current one, a second call would let anyone holding a session take over the account
    const second = await api.post('/api/user/change-password', { data: { newPassword: 'hijacked-1' } })
    expect(second.status()).toBe(409)
    expect((await second.json()).error).toMatch(/current one/)
    expect((await api.post('/api/auth/signin-password', { data: { email, password: 'first-pass1' } })).status()).toBe(200)
  } finally {
    await api.dispose()
    await sql`UPDATE users SET password_hash = NULL WHERE id = ${id}` // back to magic-link only
  }
})

test('the owner of a surprise list can’t learn how many of their gifts were bought', async () => {
  const wool = '00000000-0000-4000-8000-000000000202' // Sam's surprise list, not used by other specs
  const jordan = await apiAs(SEED.jordan.id)
  const sam = await apiAs(SEED.sam.id)
  try {
    expect((await jordan.put('/api/gift-items', { data: { id: wool, purchased_by: SEED.jordan.id } })).ok()).toBe(true)
    const lists = await (await sam.get('/api/lists')).json()
    expect(lists).toHaveLength(1)
    expect(lists[0]).not.toHaveProperty('purchased_count')
    // Nor when: the "Edited" time the drawer shows must not move on a claim
    const { giftItems } = await (await sam.get('/api/gift-items')).json()
    expect(giftItems.find((g: { id: string }) => g.id === wool).edited_at).toBeNull()
  } finally {
    await jordan.put('/api/gift-items', { data: { id: wool, purchased_by: null } })
    await jordan.dispose()
    await sam.dispose()
  }
})

test('the owner of a surprise list can’t see who is going in on a group gift', async () => {
  const morgan = await apiAs(SEED.morgan.id)
  const jordan = await apiAs(SEED.jordan.id)
  const listRes = await morgan.post('/api/lists', { data: { name: `E2E surprise ${randomUUID()}`, is_public: false } })
  expect(listRes.status(), await listRes.text()).toBe(201)
  const listId = (await listRes.json()).id
  try {
    const add = await morgan.post('/api/gift-items', { data: { owner_id: SEED.morgan.id, list_id: listId, name: 'Surprise group gift', is_group_gift: true } })
    const giftId = (await add.json()).giftItem.id
    expect((await jordan.post('/api/gift-interest', { data: { gift_item_id: giftId, user_id: SEED.jordan.id } })).ok()).toBe(true)

    const forJordan = await (await jordan.get(`/api/gift-interest?gift_item_id=${giftId}`)).json()
    expect(forJordan.interests.map((i: { user_id: string }) => i.user_id)).toEqual([SEED.jordan.id])
    const forMorgan = await (await morgan.get(`/api/gift-interest?gift_item_id=${giftId}`)).json()
    expect(forMorgan.interests).toEqual([])
  } finally {
    await sql`DELETE FROM gift_interest WHERE gift_item_id IN (SELECT id::text FROM gift_items WHERE list_id = ${listId})`
    await sql`DELETE FROM lists WHERE id = ${listId}`
    await morgan.dispose()
    await jordan.dispose()
  }
})

test.describe('gifts on a list hidden from you', () => {
  let owner: APIRequestContext // Morgan: other specs count Alex's lists
  let sam: APIRequestContext
  let listId: string
  const gifts: Record<'regular' | 'giftCard' | 'groupGift', string> = { regular: '', giftCard: '', groupGift: '' }

  test.beforeAll(async () => {
    owner = await apiAs(SEED.morgan.id)
    sam = await apiAs(SEED.sam.id)
    // Every worker runs this; list names must be unique per owner
    const res = await owner.post('/api/lists', { data: { name: `E2E hidden from Sam ${randomUUID()}`, permissions: [{ user_id: SEED.sam.id, can_view: false }] } })
    expect(res.status(), await res.text()).toBe(201)
    listId = (await res.json()).id
    const add = async (data: object) =>
      (await (await owner.post('/api/gift-items', { data: { owner_id: SEED.morgan.id, list_id: listId, ...data } })).json()).giftItem.id
    gifts.regular = await add({ name: 'Hidden regular gift' })
    gifts.giftCard = await add({ name: 'Hidden gift card', is_gift_card: true, gift_card_target_amount: 50 })
    gifts.groupGift = await add({ name: 'Hidden group gift', is_group_gift: true })
  })

  test.afterAll(async () => {
    // Contributions and interest have no foreign key to cascade from; the list cascades to its gifts
    const ids = Object.values(gifts).filter(Boolean)
    if (ids.length) {
      await sql`DELETE FROM gift_card_purchases WHERE gift_item_id = ANY(${ids})`
      await sql`DELETE FROM gift_interest WHERE gift_item_id = ANY(${ids})`
    }
    if (listId) await sql`DELETE FROM lists WHERE id = ${listId}`
    await owner.dispose()
    await sam.dispose()
  })

  test('can’t be claimed', async () => {
    const res = await sam.put('/api/gift-items', { data: { id: gifts.regular, purchased_by: SEED.sam.id } })
    expect(res.status()).toBe(404)
    const [row] = await sql`SELECT purchased_by FROM gift_items WHERE id = ${gifts.regular}`
    expect(row.purchased_by).toBeNull()
  })

  test('gift card contributions can’t be read or added', async () => {
    expect((await sam.get(`/api/gift-card-purchases?gift_item_id=${gifts.giftCard}`)).status()).toBe(404)
    expect((await sam.post('/api/gift-card-purchases', { data: { gift_item_id: gifts.giftCard, amount: 10 } })).status()).toBe(404)
    const rows = await sql`SELECT 1 FROM gift_card_purchases WHERE gift_item_id = ${gifts.giftCard}`
    expect(rows).toHaveLength(0)
  })

  test('interest in a group gift can’t be read or added', async () => {
    expect((await sam.get(`/api/gift-interest?gift_item_id=${gifts.groupGift}`)).status()).toBe(404)
    expect((await sam.post('/api/gift-interest', { data: { gift_item_id: gifts.groupGift, user_id: SEED.sam.id } })).status()).toBe(404)
    const rows = await sql`SELECT 1 FROM gift_interest WHERE gift_item_id = ${gifts.groupGift}`
    expect(rows).toHaveLength(0)
  })

  test('is still open to everyone else', async () => {
    const jordan = await apiAs(SEED.jordan.id)
    try {
      expect((await jordan.get(`/api/gift-card-purchases?gift_item_id=${gifts.giftCard}`)).status()).toBe(200)
      expect((await jordan.get(`/api/gift-interest?gift_item_id=${gifts.groupGift}`)).status()).toBe(200)
      const claim = await jordan.put('/api/gift-items', { data: { id: gifts.regular, purchased_by: SEED.jordan.id } })
      expect(claim.status()).toBe(200)
      await jordan.put('/api/gift-items', { data: { id: gifts.regular, purchased_by: null } })
    } finally {
      await jordan.dispose()
    }
  })
})

test('API routes answer a signed-out request with 401, never a sign-in redirect', async ({ request }) => {
  for (const path of ['/api/gift-item-comments?gift_item_id=x', '/api/lists/x', '/api/lists/x/permissions', '/api/gift-suggestions']) {
    const res = await request.get(path, { maxRedirects: 0 })
    expect(res.status(), path).toBe(401)
  }
})

test('a new list stores only its visibility exceptions', async () => {
  const morgan = await apiAs(SEED.morgan.id)
  const res = await morgan.post('/api/lists', { data: { name: `E2E rules ${randomUUID()}`, permissions: [{ user_id: SEED.sam.id, can_view: false }] } })
  expect(res.status(), await res.text()).toBe(201)
  const listId = (await res.json()).id
  try {
    const rows = await sql`SELECT user_id, can_view FROM list_permissions WHERE list_id = ${listId}`
    expect(rows).toEqual([{ user_id: SEED.sam.id, can_view: false }])
    for (const permissions of [
      [{ user_id: SEED.sam.id }],
      [{ user_id: 'not-a-uuid', can_view: false }],
      [{ user_id: SEED.sam.id, can_view: false }, { user_id: SEED.sam.id, can_view: true }],
    ]) {
      expect((await morgan.post('/api/lists', { data: { name: `E2E bad rules ${randomUUID()}`, permissions } })).status(), JSON.stringify(permissions)).toBe(400)
    }
  } finally {
    await sql`DELETE FROM lists WHERE id = ${listId}`
    await morgan.dispose()
  }
})

test('two first passwords set at once: one wins, the other is refused', async () => {
  const user = await throwawayUser()
  const api = await apiAs(user.id)
  try {
    const set = await Promise.all(['first-pass1', 'first-pass2'].map(async newPassword =>
      (await api.post('/api/user/change-password', { data: { newPassword } })).status()))
    expect(set.sort()).toEqual([200, 409])
    const signIns = await Promise.all(['first-pass1', 'first-pass2'].map(async password =>
      (await api.post('/api/auth/signin-password', { data: { email: user.email, password } })).status()))
    expect(signIns.sort()).toEqual([200, 401])
  } finally {
    await api.dispose()
    await user.remove()
  }
})

test('a suggestion approved twice at once becomes one gift, and is then settled', async () => {
  const target = await throwawayUser()
  const owner = await apiAs(target.id)
  const riley = await apiAs(SEED.riley.id)
  try {
    const list = await (await owner.post('/api/lists', { data: { name: 'E2E suggestions' } })).json()
    const { suggestion } = await (await riley.post('/api/gift-suggestions', { data: { target_user_id: target.id, name: 'Approved twice' } })).json()
    // Only the suggester can withdraw it
    expect((await owner.delete(`/api/gift-suggestions?id=${suggestion.id}`)).status()).toBe(404)

    const approve = () => owner.put('/api/gift-suggestions', { data: { id: suggestion.id, action: 'approve', list_id: list.id } })
    const statuses = await Promise.all([approve(), approve()].map(async res => (await res).status()))
    expect(statuses.sort()).toEqual([200, 400])
    expect(await sql`SELECT 1 FROM gift_items WHERE list_id = ${list.id}`).toHaveLength(1)

    expect((await owner.put('/api/gift-suggestions', { data: { id: suggestion.id, action: 'deny' } })).status()).toBe(400)
    expect((await riley.delete(`/api/gift-suggestions?id=${suggestion.id}`)).status()).toBe(404)
  } finally {
    await sql`DELETE FROM gift_suggestions WHERE target_user_id = ${target.id}` // no foreign key to cascade from
    await owner.dispose()
    await riley.dispose()
    await target.remove()
  }
})

test('list rules are replaced only by a well-formed set', async () => {
  const owner = await throwawayUser()
  const api = await apiAs(owner.id)
  try {
    const rules = [{ user_id: SEED.sam.id, can_view: false }]
    const { id } = await (await api.post('/api/lists', { data: { name: 'E2E rules', permissions: rules } })).json()
    const rulesNow = async () => (await (await api.get(`/api/lists/${id}/permissions`)).json()).permissions
    expect(await rulesNow()).toEqual(rules)

    for (const permissions of [undefined, null, 'x', [{ user_id: 'not-a-uuid', can_view: false }], [...rules, { user_id: SEED.sam.id, can_view: true }]]) {
      const res = await api.put(`/api/lists/${id}/permissions`, { data: { permissions } })
      expect(res.status(), JSON.stringify(permissions)).toBe(400)
    }
    expect(await rulesNow()).toEqual(rules) // a bad request never wipes them (no rules = visible to everyone)

    expect((await api.put(`/api/lists/${id}/permissions`, { data: { permissions: [] } })).status()).toBe(200)
    expect(await rulesNow()).toEqual([])
  } finally {
    await api.dispose()
    await owner.remove()
  }
})

test('a list visible only to some people is hidden from everyone else', async () => {
  const owner = await throwawayUser()
  const [ownerApi, jordan, sam] = await Promise.all([apiAs(owner.id), apiAs(SEED.jordan.id), apiAs(SEED.sam.id)])
  try {
    const list = await (await ownerApi.post('/api/lists', { data: { name: 'E2E only Jordan', permissions: [{ user_id: SEED.jordan.id, can_view: true }] } })).json()
    const { giftItem } = await (await ownerApi.post('/api/gift-items', { data: { owner_id: owner.id, list_id: list.id, name: 'For Jordan only' } })).json()
    const sees = async (api: APIRequestContext) =>
      (await (await api.get('/api/gift-items')).json()).giftItems.some((g: { id: string }) => g.id === giftItem.id)
    expect(await sees(ownerApi)).toBe(true)
    expect(await sees(jordan)).toBe(true)
    expect(await sees(sam)).toBe(false)
    expect((await sam.get(`/api/gift-item-comments?gift_item_id=${giftItem.id}`)).status()).toBe(404)
  } finally {
    await Promise.all([ownerApi.dispose(), jordan.dispose(), sam.dispose()])
    await owner.remove()
  }
})

test('an archived gift is listed for its owner only', async () => {
  const oldPhoneCase = '00000000-0000-4000-8000-000000000207' // Jordan's
  const [jordan, alex] = await Promise.all([apiAs(SEED.jordan.id), apiAs(SEED.alex.id)])
  try {
    const ids = async (api: APIRequestContext) => (await (await api.get('/api/gift-items')).json()).giftItems.map((g: { id: string }) => g.id)
    expect(await ids(jordan)).toContain(oldPhoneCase)
    expect(await ids(alex)).not.toContain(oldPhoneCase)
  } finally {
    await Promise.all([jordan.dispose(), alex.dispose()])
  }
})

test('list names are unique per owner, and other people’s lists are out of reach', async () => {
  const owner = await throwawayUser()
  const [api, sam] = await Promise.all([apiAs(owner.id), apiAs(SEED.sam.id)])
  try {
    const first = await (await api.post('/api/lists', { data: { name: 'E2E taken' } })).json()
    await api.post('/api/lists', { data: { name: 'E2E other' } })
    expect((await api.post('/api/lists', { data: { name: 'E2E taken' } })).status()).toBe(400)
    expect((await api.put(`/api/lists/${first.id}`, { data: { name: 'E2E other' } })).status()).toBe(400)

    const path = `/api/lists/${first.id}`
    expect((await sam.get(path)).status()).toBe(404)
    expect((await sam.put(path, { data: { name: 'Mine now' } })).status()).toBe(404)
    expect((await sam.delete(path)).status()).toBe(404)
    expect((await sam.get(`${path}/permissions`)).status()).toBe(404)
    expect((await sam.put(`${path}/permissions`, { data: { permissions: [] } })).status()).toBe(404)
    expect(await sql`SELECT name FROM lists WHERE id = ${first.id}`).toEqual([{ name: 'E2E taken' }])
  } finally {
    await Promise.all([api.dispose(), sam.dispose()])
    await owner.remove()
  }
})

test('interest in a group gift is always your own, and only once', async () => {
  const owner = await throwawayUser()
  const [ownerApi, sam] = await Promise.all([apiAs(owner.id), apiAs(SEED.sam.id)])
  let giftId = ''
  try {
    const list = await (await ownerApi.post('/api/lists', { data: { name: 'E2E group' } })).json()
    giftId = (await (await ownerApi.post('/api/gift-items', { data: { owner_id: owner.id, list_id: list.id, name: 'Group gift', is_group_gift: true } })).json()).giftItem.id
    // A user_id in the body is ignored: Sam can't sign Jordan up
    expect((await sam.post('/api/gift-interest', { data: { gift_item_id: giftId, user_id: SEED.jordan.id } })).ok()).toBe(true)
    expect((await sam.post('/api/gift-interest', { data: { gift_item_id: giftId } })).status()).toBe(400)
    expect(await sql`SELECT user_id FROM gift_interest WHERE gift_item_id = ${giftId}`).toEqual([{ user_id: SEED.sam.id }])
  } finally {
    if (giftId) await sql`DELETE FROM gift_interest WHERE gift_item_id = ${giftId}` // no foreign key to cascade from
    await Promise.all([ownerApi.dispose(), sam.dispose()])
    await owner.remove()
  }
})

test('you can delete only your own comments', async () => {
  const [comment] = await sql`SELECT id FROM gift_item_comments WHERE content = 'I can chip in $80.'` // Sam's
  const alex = await apiAs(SEED.alex.id)
  try {
    expect((await alex.delete(`/api/gift-item-comments?id=${comment.id}`)).status()).toBe(404)
    expect(await sql`SELECT 1 FROM gift_item_comments WHERE id = ${comment.id}`).toHaveLength(1)
  } finally {
    await alex.dispose()
  }
})

test('the profile says whether you have a password and get the daily email', async () => {
  const user = await throwawayUser()
  const [jordan, newcomer] = await Promise.all([apiAs(SEED.jordan.id), apiAs(user.id)])
  try {
    expect(await (await jordan.get('/api/user/profile')).json()).toMatchObject({ hasPassword: true, digestOptIn: true })
    expect(await (await newcomer.get('/api/user/profile')).json()).toMatchObject({ hasPassword: false, digestOptIn: false })
  } finally {
    await Promise.all([jordan.dispose(), newcomer.dispose()])
    await user.remove()
  }
})

test('an Etsy link previews its title from the URL', async () => {
  const api = await apiAs(SEED.alex.id)
  try {
    const res = await api.post('/api/og-data', { data: { url: 'https://www.etsy.com/listing/123456/hand-knit-wool-scarf' } })
    expect((await res.json()).ogData).toMatchObject({ title: 'Hand Knit Wool Scarf', siteName: 'etsy.com' })
  } finally {
    await api.dispose()
  }
})
