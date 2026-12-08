import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/neon'
import { canView } from '@/lib/gift-privacy'
import { sendNewItemsDigest, type DigestItem } from '@/lib/email'
import { isValidLocale, defaultLocale } from '@/lib/i18n-config'

/**
 * Daily email of new gifts, run by Vercel Cron (vercel.json), which sends
 * `Authorization: Bearer $CRON_SECRET`. Only users who ticked digest_opt_in get it.
 *
 * ponytail: a fixed 24-hour window. Cron timing drifts a little, so an item added near the
 * boundary can show up twice or not at all. Upgrade path: a users.digest_sent_at column.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Each recipient gets gifts other people added, on lists that recipient can see.
  // e2e/agent-access.spec.ts checks that a hidden list stays out of the digest.
  const rows = await sql`
    SELECT
      u.id AS recipient_id,
      u.email,
      u.name AS recipient_name,
      u.preferred_locale,
      gi.name,
      gi.price,
      gi.currency,
      u_owner.name AS owner_name
    FROM users u
    JOIN gift_items gi ON gi.owner_id <> u.id
    JOIN lists l ON gi.list_id = l.id
    LEFT JOIN users u_owner ON gi.owner_id = u_owner.id
    WHERE u.digest_opt_in
    AND gi.created_at > NOW() - INTERVAL '24 hours'
    AND gi.archived = FALSE
    AND ${canView(sql`u.id`)}
    ORDER BY u.id, u_owner.name, gi.created_at
  `

  type Digest = { email: string; name: string | null; locale: string; items: DigestItem[] }
  const byRecipient = new Map<string, Digest>()
  for (const r of rows) {
    const entry: Digest = byRecipient.get(r.recipient_id) ??
      { email: r.email, name: r.recipient_name, locale: r.preferred_locale, items: [] }
    entry.items.push({ name: r.name, owner_name: r.owner_name, price: r.price, currency: r.currency })
    byRecipient.set(r.recipient_id, entry)
  }

  const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000'
  const sent: Record<string, string[]> = {}
  for (const { email, name, locale, items } of byRecipient.values()) {
    const lang = isValidLocale(locale) ? locale : defaultLocale
    await sendNewItemsDigest(email, name, items, `${baseUrl}/${lang}`, lang)
    sent[email] = items.map(i => i.name)
  }

  return NextResponse.json({ sent })
}
