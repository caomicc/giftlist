import { randomUUID } from 'crypto'
import { test, expect, signInAs, fakeSignIn, SEED, type Page } from './fixtures'
import { sql, sessionFor, throwawayUser } from './db'

test('signed-out visitors are sent to sign in', async ({ page }) => {
  await page.goto('/en/profile')
  await expect(page).toHaveURL(/\/en\/auth\/signin$/)
  await expect(page.getByRole('heading', { name: 'Sign in to Meep' })).toBeVisible()
})

test('the browser language picks the locale', async ({ browser }) => {
  const page = await browser.newPage({ locale: 'ru-RU' })
  await page.goto('/')
  await expect(page).toHaveURL(/\/ru\/auth\/signin$/)
})

test('the language switcher changes locale', async ({ page }) => {
  await page.goto('/en/auth/signin')
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: /Русский/ }).click()
  await expect(page).toHaveURL(/\/ru\/auth\/signin$/)
})

test('wrong password shows the server error', async ({ page }) => {
  let body: unknown
  await page.route('**/api/auth/signin-password', route => {
    body = route.request().postDataJSON()
    return route.fulfill({ status: 401, json: { error: 'Invalid email or password' } })
  })
  await page.goto('/en/auth/signin')
  await page.getByLabel('Email').fill('someone@example.com')
  await page.getByPlaceholder('Enter your password').fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText('Invalid email or password')).toBeVisible()
  expect(body).toEqual({ email: 'someone@example.com', password: 'wrong-password' })
})

test('requesting a magic link leads to the check-your-email page', async ({ page }) => {
  let body: unknown
  await page.route('**/api/auth/signin', route => {
    body = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/en/auth/signin')
  await page.getByRole('tab', { name: 'Magic Link' }).click()
  await page.getByRole('tabpanel').getByLabel('Email').fill('someone@example.com')
  await page.getByRole('button', { name: 'Send Magic Link' }).click()
  await expect(page).toHaveURL(/\/en\/auth\/verify-request\?email=someone%40example\.com$/)
  await expect(page.getByText('Check your email')).toBeVisible()
  expect(body).toEqual({ email: 'someone@example.com' })
})

test('an expired magic link explains what happened', async ({ page }) => {
  await page.goto('/en/auth/signin?error=expired-link')
  await expect(page.getByText('This magic link has expired or has already been used.')).toBeVisible()
})

test('a stale session cookie lands on sign-in instead of looping', async ({ page }) => {
  // e.g. the session expired or the local database was reset
  await page.context().addCookies([{ name: 'session-token', value: 'stale', url: 'http://localhost:3100' }])
  await page.goto('/en')
  await expect(page).toHaveURL(/\/en\/auth\/signin$/)
  await expect(page.getByLabel('Email')).toBeVisible()
})

test('a signed-in user who opens sign-in goes to their lists', async ({ page }) => {
  await signInAs(page, SEED.alex.email)
  await page.goto('/en/auth/signin')
  await expect(page).toHaveURL(/\/en$/)
})

test('forgot password switches to the sign-in link, keeping the email', async ({ page }) => {
  await page.goto('/en/auth/signin')
  await page.getByLabel('Email').fill('alex@example.com')
  await page.getByRole('button', { name: 'Forgot your password? Email me a sign-in link' }).click()
  await expect(page.getByRole('tab', { name: 'Magic Link' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('Email')).toHaveValue('alex@example.com')
})

test('the sign-in button says “Sign in”', async ({ page }) => {
  await page.goto('/en/auth/signin')
  await expect(page.getByRole('heading', { name: 'Sign in to Meep' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
})

test('the app can be added to a home screen', async ({ page }) => {
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ short_name: 'Meep', display: 'standalone' })
  await page.goto('/en/auth/signin')
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1)
  const href = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  const icon = await page.request.get(href!)
  expect(icon.status()).toBe(200)
  expect(icon.headers()['content-type']).toContain('image/png')
})

test('the daily email starts unticked at signup and is sent when ticked', async ({ page }) => {
  let body: { digestOptIn?: boolean } | undefined
  await page.route('**/api/auth/register', route => {
    body = route.request().postDataJSON()
    return route.fulfill({ status: 400, json: { error: 'stop here' } })
  })
  await page.goto('/en/auth/register')
  const optIn = page.getByLabel(/daily list of new gifts/)
  await expect(optIn).not.toBeChecked()
  await page.getByLabel('Email address').fill('new@example.com')
  await page.getByLabel('Password', { exact: true }).fill('secret123')
  await page.getByLabel('Confirm Password').fill('secret123')
  await optIn.click()
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect(page.getByText('stop here')).toBeVisible()
  expect(body?.digestOptIn).toBe(true)
})

test('a magic link signs you in once, creating the account on first use', async ({ request }) => {
  const existing = await throwawayUser()
  const newEmail = `e2e-${randomUUID()}@example.com`
  try {
    for (const email of [newEmail, existing.email]) {
      const token = randomUUID()
      await sql`INSERT INTO verification_tokens (identifier, token, expires) VALUES (${email}, ${token}, NOW() + INTERVAL '1 hour')`
      const link = `/api/auth/verify?token=${token}&email=${encodeURIComponent(email)}`

      const res = await request.get(link, { maxRedirects: 0 })
      expect(res.status(), email).toBe(307)
      expect(new URL(res.headers().location).pathname).toBe('/')
      expect((await (await request.get('/api/user/profile')).json()).email).toBe(email)

      const reused = await request.get(link, { maxRedirects: 0 })
      expect(reused.headers().location).toContain('error=expired-link')
    }
    expect(await sql`SELECT id FROM users WHERE email = ${existing.email}`).toEqual([{ id: existing.id }])
  } finally {
    await sql`DELETE FROM users WHERE email = ${newEmail}`
    await existing.remove()
  }
})

test('a magic-link user sets a first password once', async ({ page }) => {
  const user = await throwawayUser()
  try {
    await page.context().addCookies([{ name: 'session-token', value: await sessionFor(user.id), url: 'http://localhost:3100' }])
    const setPassword = async (password: string) => {
      await page.goto('/en/auth/set-password')
      await page.getByLabel('Password', { exact: true }).fill(password)
      await page.getByLabel('Confirm Password').fill(password)
      await page.getByRole('button', { name: 'Set Password' }).click()
    }
    await setPassword('first-pass1')
    await expect(page).toHaveURL(/\/en$/)
    const signIn = await page.request.post('/api/auth/signin-password', { data: { email: user.email, password: 'first-pass1' } })
    expect(signIn.status()).toBe(200)

    await setPassword('second-pass1')
    await expect(page.getByText(/already have a password/)).toBeVisible()
  } finally {
    await user.remove()
  }
})

test('the user menu offers to set a password only to people without one', async ({ page }) => {
  const openMenu = async (p: Page) => {
    await p.goto('/en/profile')
    await p.getByRole('button', { name: 'My Profile' }).click()
    await expect(p.getByRole('menuitem', { name: 'Profile Settings' })).toBeVisible()
  }
  await fakeSignIn(page, { id: 'e2e-user', email: 'e2e@example.com', name: 'Test User', hasPassword: false })
  await openMenu(page)
  await expect(page.getByRole('menuitem', { name: 'Set Password' })).toBeVisible()

  await page.unrouteAll()
  await fakeSignIn(page, { id: 'e2e-user', email: 'e2e@example.com', name: 'Test User', hasPassword: true })
  await openMenu(page)
  await expect(page.getByRole('menuitem', { name: 'Set Password' })).toHaveCount(0)
})

test('a path that isn’t a locale is a 404, not a server error', async ({ request }) => {
  for (const path of ['/robots.txt', '/wp-login.php']) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404)
  }
})
