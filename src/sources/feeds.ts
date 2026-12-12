import { HttpError } from "../lib/http"

// RSS sources for the blog, links and newsletter. Parsing is regex based: the
// feeds come from one known generator and are well formed.

export type Section = "thoughts" | "links" | "posts" | "newsletter" | "other"

export interface FeedItem {
  title: string
  link: string
  description: string
  content: string
  type: string
  pub_date: string // as published in the feed (RFC 822)
  categories: string[]
}

export interface BlogItem {
  title: string
  link: string
  content: string
  description: string
  pub_date: string
  slug: string
  section: Section
  categories: string[]
}

export function extractTag(text: string, tag: string): string {
  const match = text.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\/${tag}>`))
  return match ? match[1].trim() : ""
}

export function extractCdata(text: string): string {
  const match = text.match(/<!\[CDATA\[([\s\S]*?)\]\]>/)
  return match ? match[1].trim() : ""
}

function cdataOrText(raw: string, tag: string): string {
  const value = extractTag(raw, tag)
  return extractCdata(value) || value
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", "#39": "'" }

export function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, e) => ENTITIES[e])
}

export function slugFromLink(link: string): string {
  let path = link
  try {
    path = new URL(link).pathname
  } catch {
    // not a URL, use as-is
  }
  const parts = path.replace(/\/$/, "").split("/").filter(Boolean)
  return parts[parts.length - 1] || ""
}

export function sectionFromLink(link: string): Section {
  let path = link
  try {
    path = new URL(link).pathname
  } catch {
    // not a URL
  }
  if (path.includes("/thoughts/")) return "thoughts"
  if (path.includes("/links/")) return "links"
  if (path.includes("/posts/")) return "posts"
  if (path.includes("/newsletter/")) return "newsletter"
  return "other"
}

export function parseFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = []
  const itemRegex = /<item>([\s\S]*?)<\/item>/g
  let m
  while ((m = itemRegex.exec(xml)) !== null) {
    const raw = m[1]
    const title = extractTag(raw, "title")
    const link = extractTag(raw, "link")
    if (!title || !link) continue
    const categories = [...raw.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)]
      .map(c => (extractCdata(c[1]) || c[1]).trim().toLowerCase())
      .filter(Boolean)
    items.push({
      title,
      link,
      description: cdataOrText(raw, "description"),
      content: cdataOrText(raw, "content"),
      type: cdataOrText(raw, "type") || "newsletter",
      pub_date: extractTag(raw, "pubDate"),
      categories,
    })
  }
  return items
}

export function toBlogItem(item: FeedItem): BlogItem {
  return {
    title: item.title,
    link: item.link,
    content: item.content,
    description: item.description,
    pub_date: item.pub_date,
    slug: slugFromLink(item.link),
    section: sectionFromLink(item.link),
    categories: item.categories,
  }
}

// RSS dates look like "Fri, 04 Dec 2026 00:00:00 GMT". Anything Date.parse
// understands becomes ISO 8601; anything else is returned unchanged.
export function toIsoDate(value: string): string {
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? value : new Date(parsed).toISOString()
}

// ─── Fetching ────────────────────────────────────────────────────────────────

// Parsed feeds are memoized per isolate for a few minutes. The full blog feed
// is close to 2 MB, so re-fetching and re-parsing it per request is wasteful.
const memo = new Map<string, { at: number; value: Promise<FeedItem[]> }>()
const FEED_TTL_MS = 5 * 60_000

export async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "apis.meetgor.com (+https://apis.meetgor.com)" },
    cf: { cacheTtl: 300, cacheEverything: true },
  } as RequestInit)
  // The URL stays out of the message: it ends up in problem details, and an
  // upstream URL set through env may carry a token.
  if (!res.ok) throw new Error(`upstream returned ${res.status}`)
  return res.text()
}

export function loadFeed(url: string): Promise<FeedItem[]> {
  const hit = memo.get(url)
  if (hit && Date.now() - hit.at < FEED_TTL_MS) return hit.value
  const value = fetchText(url).then(parseFeed)
  memo.set(url, { at: Date.now(), value })
  value.catch(() => memo.delete(url))
  return value
}

// Same as loadFeed, but upstream failures become a 502 problem.
export async function loadFeedOr502(url: string, what: string): Promise<FeedItem[]> {
  try {
    return await loadFeed(url)
  } catch (err) {
    throw new HttpError(502, "upstream-unavailable", `The ${what} feed could not be fetched: ${err instanceof Error ? err.message : String(err)}`)
  }
}
