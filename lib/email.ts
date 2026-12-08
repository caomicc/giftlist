import nodemailer from 'nodemailer'
import { getDictionary } from './i18n'
import type { Locale } from './i18n-config'
import { formatCurrency } from './currency'

// SMTP. Resend: EMAIL_SERVER_HOST=smtp.resend.com, EMAIL_SERVER_USER=resend,
// EMAIL_SERVER_PASSWORD=<API key>. Unset host falls back to Gmail.
function createTransporter() {
  const port = Number(process.env.EMAIL_SERVER_PORT || 465)
  return nodemailer.createTransport({
    host: process.env.EMAIL_SERVER_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: {
      user: process.env.EMAIL_SERVER_USER,
      pass: process.env.EMAIL_SERVER_PASSWORD,
    },
  })
}

// Development without SMTP settings logs emails instead of sending them
function isEmailConfigured() {
  return process.env.NODE_ENV !== 'development' ||
    (process.env.EMAIL_SERVER_USER && process.env.EMAIL_SERVER_USER !== 'your-email@gmail.com')
}

type Mail = { to: string; subject: string; html: string; text: string }

/** Sends one email, or logs it (subject, recipient, `devLog`) when email isn't configured. False if sending failed. */
async function send(mail: Mail, devLog: string[]): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.log([`📧 ${mail.subject} (development: not sent)`, `To: ${mail.to}`, ...devLog].join('\n'))
    return true
  }
  try {
    await createTransporter().sendMail({ from: process.env.EMAIL_FROM, ...mail })
    return true
  } catch (error) {
    console.error(`Failed to send "${mail.subject}" to ${mail.to}:`, error)
    return false
  }
}

export async function sendMagicLink(email: string, magicLink: string) {
  const sent = await send({
    to: email,
    subject: 'Sign in to Gift List',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">Sign in to Gift List</h2>
        <p>Click the link below to sign in to your Gift List account:</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${magicLink}"
             style="background-color: #0070f3; color: white; padding: 12px 24px;
                    text-decoration: none; border-radius: 6px; display: inline-block;">
            Sign In
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">
          This link will expire in 24 hours. If you didn't request this email, you can safely ignore it.
        </p>
        <p style="color: #666; font-size: 14px;">
          Or copy and paste this URL into your browser:<br>
          <a href="${magicLink}" style="color: #0070f3;">${magicLink}</a>
        </p>
      </div>
    `,
    text: `
      Sign in to Gift List

      Click this link to sign in: ${magicLink}

      This link will expire in 24 hours.
    `
  }, [`🔗 ${magicLink}`])

  if (!sent) {
    // Fallback so a failed email can still be completed by hand from the logs
    console.log(`🚨 EMAIL FAILED - FALLBACK MAGIC LINK for ${email}: ${magicLink}`)
    // Still throw so the user knows email failed
    throw new Error('Failed to send magic link')
  }
}

/**
 * Send notification when someone suggests a gift. Never throws: a failed email is only logged.
 */
export async function sendSuggestionNotification(
  toEmail: string,
  recipientName: string,
  suggesterName: string | null, // null if anonymous
  itemName: string,
  appUrl: string
) {
  const fromDisplay = suggesterName || 'Someone'
  await send({
    to: toEmail,
    subject: `${fromDisplay} suggested a gift idea for you!`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">New Gift Suggestion! 💡</h2>
        <p>Hi ${recipientName},</p>
        <p><strong>${fromDisplay}</strong> thinks you might like:</p>
        <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <p style="font-size: 18px; margin: 0; color: #333;">${itemName}</p>
        </div>
        <p>Log in to view the suggestion and add it to your list:</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${appUrl}"
             style="background-color: #eab308; color: white; padding: 12px 24px;
                    text-decoration: none; border-radius: 6px; display: inline-block;">
            View Suggestion
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">
          You can approve this suggestion to add it to your wishlist, or decline it if it's not your style.
        </p>
      </div>
    `,
    text: `
      New Gift Suggestion!

      Hi ${recipientName},

      ${fromDisplay} thinks you might like: ${itemName}

      Log in to view the suggestion: ${appUrl}
    `
  }, [`🎁 ${itemName}`])
}

/**
 * Send notification when a suggestion is declined (with optional reason). Never throws.
 */
export async function sendSuggestionDeclinedNotification(
  toEmail: string,
  suggesterName: string,
  recipientName: string,
  itemName: string,
  reason?: string
) {
  await send({
    to: toEmail,
    subject: `Update on your gift suggestion for ${recipientName}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">Suggestion Update</h2>
        <p>Hi ${suggesterName},</p>
        <p>${recipientName} reviewed your gift suggestion:</p>
        <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <p style="font-size: 18px; margin: 0; color: #333;">${itemName}</p>
        </div>
        <p>Unfortunately, they've decided to pass on this one.</p>
        ${reason ? `
        <p><strong>Their note:</strong></p>
        <p style="font-style: italic; color: #666;">"${reason}"</p>
        ` : ''}
        <p style="color: #666; font-size: 14px;">
          Don't worry - your other suggestions might be just what they're looking for!
        </p>
      </div>
    `,
    text: `
      Suggestion Update

      Hi ${suggesterName},

      ${recipientName} reviewed your gift suggestion: ${itemName}

      Unfortunately, they've decided to pass on this one.
      ${reason ? `\nTheir note: "${reason}"` : ''}
    `
  }, [`🎁 ${itemName}`, ...(reason ? [`📝 ${reason}`] : [])])
}

export interface DigestItem {
  name: string
  owner_name: string | null
  price: string | null
  currency: string | null
}

// Item and owner names are typed by family members, so they are escaped before going into HTML
const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Daily email: gifts other people added in the last day, on lists the recipient can see.
 * Sent by /api/cron/digest; days with nothing new send nothing.
 */
export async function sendNewItemsDigest(
  toEmail: string,
  recipientName: string | null,
  items: DigestItem[],
  appUrl: string,
  locale: Locale
) {
  const t = (await getDictionary(locale, 'emails')).digest
  const greeting = t.greeting.replace('{{name}}', recipientName || toEmail)
  const line = (i: DigestItem) =>
    [i.owner_name, i.name].filter(Boolean).join(': ') +
    (i.price ? ` (${formatCurrency(i.price, i.currency || 'USD', locale)})` : '')

  // Never throws: one failed digest shouldn't stop the rest
  await send({
    to: toEmail,
    subject: t.subject,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">${escapeHtml(t.heading)}</h2>
        <p>${escapeHtml(greeting)}</p>
        <p>${escapeHtml(t.intro)}</p>
        <ul style="background-color: #f5f5f5; padding: 20px 20px 20px 40px; border-radius: 8px; margin: 20px 0;">
          ${items.map(i => `<li style="margin: 6px 0; color: #333;">${escapeHtml(line(i))}</li>`).join('')}
        </ul>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${escapeHtml(appUrl)}"
             style="background-color: #7c3aed; color: white; padding: 12px 24px;
                    text-decoration: none; border-radius: 6px; display: inline-block;">
            ${escapeHtml(t.button)}
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">${escapeHtml(t.footer)}</p>
      </div>
    `,
    text: [greeting, '', t.intro, ...items.map(i => `• ${line(i)}`), '', `${t.button}: ${appUrl}`, '', t.footer].join('\n'),
  }, items.map(i => `• ${line(i)}`))
}
