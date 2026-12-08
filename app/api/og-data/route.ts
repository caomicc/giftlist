import { getApiUser } from '@/lib/auth'
import { unauthorized } from '@/lib/gift-privacy'
import { NextRequest, NextResponse } from 'next/server'
import * as cheerio from 'cheerio'
import { fetchAmazonProduct } from '@/lib/amazon'

/** Etsy blocks scraping, so read the title off the listing URL (/listing/<id>/<slug>). */
function extractBasicDataFromUrl(url: URL) {
  const pathParts = url.pathname.split('/')
  const slug = pathParts[pathParts.indexOf('listing') + 2]
  if (!pathParts.includes('listing') || !slug) return null

  const siteName = url.hostname.replace('www.', '')
  return {
    title: slug.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase()).substring(0, 100),
    description: `Product from ${siteName}`,
    image: null,
    siteName,
    type: 'product',
    url: url.toString(),
    price: null,
  }
}

export async function POST(request: NextRequest) {
  const currentUser = await getApiUser()
  if (!currentUser) return unauthorized()

  try {
    const { url } = await request.json()

    if (!url) {
      return NextResponse.json(
        { error: 'URL is required' },
        { status: 400 }
      )
    }

    // Validate URL format
    let validUrl: URL
    try {
      validUrl = new URL(url)
    } catch {
      return NextResponse.json(
        { error: 'Invalid URL format' },
        { status: 400 }
      )
    }

    // Check if this is Amazon and use the Amazon API
    const hostname = validUrl.hostname.toLowerCase()
    const isAmazon = hostname.includes('amazon.com') ||
      hostname.includes('amazon.co.uk') ||
      hostname.includes('amazon.ca')

    if (isAmazon) {
      try {
        const amazonData = await fetchAmazonProduct(url)

        // Check if amazonData has the required properties
        if ('title' in amazonData) {
          // Convert Amazon API response to OG data format
          return NextResponse.json({
            ogData: {
              title: amazonData.title,
              description: amazonData.description,
              image: amazonData.image_url,
              siteName: 'Amazon',
              type: 'product',
              url: amazonData.url || url,
              price: amazonData.price ? `${amazonData.price} ${amazonData.currency}` : null,
              currency: amazonData.currency || null,
            }
          })
        }
      } catch (error) {
        console.warn('Amazon API failed, falling back to the page itself:', error)
        // Fall through to try scraping or URL parsing
      }
    }

    // Check if this is Etsy (blocked from scraping)
    const isBlockedDomain = hostname.includes('etsy.com')

    if (isBlockedDomain) {
      // For blocked domains, try to extract basic info from URL
      const basicData = extractBasicDataFromUrl(validUrl)
      if (basicData) {
        return NextResponse.json({ ogData: basicData })
      }
    }

    // Try different approaches based on the domain
    let headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
      'Sec-Ch-Ua-Mobile': '?0',
      'Sec-Ch-Ua-Platform': '"macOS"',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1',
      'Upgrade-Insecure-Requests': '1',
    }

    // Special handling for Etsy
    if (isBlockedDomain) {
      headers = {
        ...headers,
        'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        'Accept': '*/*',
      }
    }

    const response = await fetch(validUrl.toString(), {
      headers,
      signal: AbortSignal.timeout(15000),
    })

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const html = await response.text()
    const $ = cheerio.load(html)

    // Extract OpenGraph and meta data using cheerio
    const getMetaContent = (property: string, attribute: 'property' | 'name' = 'property') => {
      return $(`meta[${attribute}="${property}"]`).attr('content') || null
    }

    const ogData = {
      title: getMetaContent('og:title') ||
        getMetaContent('title', 'name') ||
        $('title').text() ||
        null,
      description: getMetaContent('og:description') ||
        getMetaContent('description', 'name') ||
        null,
      image: getMetaContent('og:image') ||
        getMetaContent('twitter:image') ||
        getMetaContent('twitter:image:src') ||
        null,
      siteName: getMetaContent('og:site_name') ||
        validUrl.hostname ||
        null,
      type: getMetaContent('og:type') || 'website',
      url: getMetaContent('og:url') || url,
      price: getMetaContent('product:price:amount') ||
        getMetaContent('price') ||
        null,
      currency: getMetaContent('product:price:currency') ||
        getMetaContent('og:price:currency') ||
        null,
    }

    // Clean up the data
    if (ogData.title) {
      ogData.title = ogData.title.trim().substring(0, 200) // Limit title length
    }
    if (ogData.description) {
      ogData.description = ogData.description.trim().substring(0, 500) // Limit description length
    }
    if (ogData.image) {
      // Relative or absolute, always https
      try {
        ogData.image = new URL(ogData.image, validUrl).toString().replace(/^http:\/\//, 'https://')
      } catch {
        ogData.image = null
      }
    }

    return NextResponse.json({ ogData })
  } catch (error) {
    console.error('Failed to fetch OG data:', error)

    // Provide more detailed error information
    if (error instanceof Error) {
      if (error.name === 'TimeoutError') {
        return NextResponse.json(
          { error: 'Request timeout - website took too long to respond' },
          { status: 408 }
        )
      }
      if (error.message.includes('HTTP error')) {
        return NextResponse.json(
          { error: `Website returned an error: ${error.message}` },
          { status: 502 }
        )
      }
    }

    return NextResponse.json(
      { error: 'Failed to fetch webpage data' },
      { status: 500 }
    )
  }
}
