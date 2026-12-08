"use client"

import { useState, useEffect } from "react"
import type { GiftSuggestion } from "@/lib/neon"

async function getSuggestions(type: 'incoming' | 'outgoing'): Promise<GiftSuggestion[]> {
  try {
    const response = await fetch(`/api/gift-suggestions?type=${type}`)
    if (response.ok) return (await response.json()).suggestions
    if (response.status !== 401) console.warn(`Suggestions (${type}) fetch failed with status:`, response.status)
  } catch (err) {
    console.warn(`Failed to fetch ${type} suggestions:`, err)
  }
  return []
}

/** Sends a request to /api/gift-suggestions; throws on failure (callers show their own message). */
async function send(method: string, body?: unknown, query = '') {
  const response = await fetch(`/api/gift-suggestions${query}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Suggestion ${method} failed (${response.status})`)
  return response.json()
}

export function useSuggestionData() {
  const [incomingSuggestions, setIncomingSuggestions] = useState<GiftSuggestion[]>([])
  const [outgoingSuggestions, setOutgoingSuggestions] = useState<GiftSuggestion[]>([])

  const setStatus = (id: string, changes: Partial<GiftSuggestion>) =>
    setIncomingSuggestions((prev) => prev.map((s) => (s.id === id ? { ...s, ...changes } : s)))

  const createSuggestion = async (suggestion: {
    target_user_id: string
    name?: string
    description?: string
    price?: string
    currency?: string
    link?: string
    image_url?: string
    is_anonymous?: boolean
    og_title?: string
    og_description?: string
    og_image?: string
    og_site_name?: string
  }) => {
    const { suggestion: newSuggestion } = await send('POST', suggestion)
    setOutgoingSuggestions((prev) => [newSuggestion, ...prev])
  }

  const approveSuggestion = async (suggestionId: string, listId: string) => {
    await send('PUT', { id: suggestionId, action: 'approve', list_id: listId })
    setStatus(suggestionId, { status: 'approved' })
  }

  const denySuggestion = async (suggestionId: string, denialReason?: string) => {
    await send('PUT', { id: suggestionId, action: 'deny', denial_reason: denialReason })
    setStatus(suggestionId, { status: 'denied', denial_reason: denialReason || null })
  }

  // Only the suggester can delete, and only while it's pending
  const deleteSuggestion = async (suggestionId: string) => {
    await send('DELETE', undefined, `?id=${suggestionId}`)
    setOutgoingSuggestions((prev) => prev.filter((s) => s.id !== suggestionId))
  }

  useEffect(() => {
    let ignore = false
    Promise.all([getSuggestions('incoming'), getSuggestions('outgoing')]).then(([incoming, outgoing]) => {
      if (ignore) return
      setIncomingSuggestions(incoming)
      setOutgoingSuggestions(outgoing)
    })
    return () => { ignore = true }
  }, [])

  return {
    incomingSuggestions,
    outgoingSuggestions,
    pendingCount: incomingSuggestions.filter((s) => s.status === 'pending').length,
    createSuggestion,
    approveSuggestion,
    denySuggestion,
    deleteSuggestion,
  }
}
