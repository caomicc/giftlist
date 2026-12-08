import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { randomBytes } from 'crypto'
import bcrypt from 'bcryptjs'
import { sendMagicLink } from "./email"
import { sql, type User } from "./neon"

type Session = { id: string; user: User; expires: Date }

/** A 30-day browser session for `userId`, set as the session cookie. */
async function startSession(userId: string) {
  const sessionToken = randomBytes(32).toString('hex')
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  await sql`
    INSERT INTO sessions (session_token, user_id, expires)
    VALUES (${sessionToken}, ${userId}, ${expires})
  `
  ;(await cookies()).set('session-token', sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    expires,
    path: '/'
  })
}

export async function signInWithPassword(email: string, password: string) {
  const [user] = await sql`
    SELECT * FROM users
    WHERE email = ${email} AND password_hash IS NOT NULL
  `
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return null

  await startSession(user.id)
  return user
}

export async function registerWithPassword(email: string, password: string, name?: string, digestOptIn = false) {
  const [existingUser] = await sql`SELECT id FROM users WHERE email = ${email}`
  if (existingUser) throw new Error('User already exists')

  const passwordHash = await bcrypt.hash(password, 12)
  const [user] = await sql`
    INSERT INTO users (email, password_hash, name, email_verified, digest_opt_in)
    VALUES (${email}, ${passwordHash}, ${name || null}, NOW(), ${digestOptIn})
    RETURNING *
  `
  await startSession(user.id)
  return user
}

export async function userHasPassword(email: string): Promise<boolean> {
  const [user] = await sql`SELECT password_hash FROM users WHERE email = ${email}`
  return user && user.password_hash !== null
}

// Create a magic link and send it via email
export async function createMagicLink(email: string) {
  const token = randomBytes(32).toString('hex')
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours

  await sql`
    INSERT INTO verification_tokens (identifier, token, expires)
    VALUES (${email}, ${token}, ${expires})
    ON CONFLICT (identifier, token) DO UPDATE SET expires = ${expires}
  `

  const baseUrl = process.env.NEXTAUTH_URL
    || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')
  const magicLink = `${baseUrl}/api/auth/verify?token=${token}&email=${encodeURIComponent(email)}`
  await sendMagicLink(email, magicLink)
}

/** Signs in with a magic link: the user (created on first use), or null if the link is invalid or expired. */
export async function verifyMagicLink(token: string, email: string) {
  const [verification] = await sql`
    SELECT 1 FROM verification_tokens
    WHERE identifier = ${email} AND token = ${token} AND expires > NOW()
  `
  if (!verification) return null

  const [user] = await sql`
    INSERT INTO users (email, email_verified) VALUES (${email}, NOW())
    ON CONFLICT (email) DO UPDATE SET email_verified = NOW()
    RETURNING *
  `
  await startSession(user.id)
  // Only spend the token once everything else succeeded
  await sql`DELETE FROM verification_tokens WHERE identifier = ${email} AND token = ${token}`
  return user
}

/** The agent token from an `Authorization: Bearer …` header, if the request has one. */
async function getBearerToken(): Promise<string | null> {
  const authorization = (await headers()).get('authorization')
  return authorization?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null
}

// Get current session: the browser's cookie, or an agent token (a named session row) sent as a bearer header
export async function getSession(): Promise<Session | null> {
  const cookieStore = await cookies()
  const sessionToken = cookieStore.get('session-token')?.value ?? await getBearerToken()

  if (!sessionToken) {
    return null
  }

  // Named columns: sessions and users share id, name and created_at
  const [session] = await sql`
    SELECT s.id, s.user_id, s.expires, u.email, u.name, u.created_at FROM sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.session_token = ${sessionToken} AND s.expires > NOW()
  `

  if (!session) {
    return null
  }

  return {
    id: session.id,
    user: {
      id: session.user_id,
      email: session.email,
      name: session.name,
      created_at: session.created_at
    },
    expires: session.expires
  }
}

/**
 * For routes that change how you sign in (passwords, agent tokens): agent tokens may use the
 * site but not these, so a leaked token can't set a password or mint more tokens.
 */
export async function getBrowserSession(): Promise<Session | null> {
  return (await getBearerToken()) ? null : getSession()
}

// Sign out
export async function signOut() {
  const cookieStore = await cookies()
  const sessionToken = cookieStore.get('session-token')?.value

  if (sessionToken) {
    await sql`DELETE FROM sessions WHERE session_token = ${sessionToken}`
  }

  cookieStore.delete('session-token')
}

// For API routes: returns the signed-in user or null (never redirects).
// proxy.ts does not run on /api, so every API handler must check this itself.
export async function getApiUser(): Promise<User | null> {
  const session = await getSession()
  return session?.user ?? null
}

// For pages: redirects to sign-in. API routes use getApiUser() and return a 401 instead.
export async function requireAuth(): Promise<User> {
  const session = await getSession()
  if (!session) {
    redirect('/auth/signin')
  }
  return session.user
}
