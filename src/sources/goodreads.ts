// Goodreads retired the shelf RSS feed (list_rss returns 404 for every user)
// and shelf pages need a sign-in. Two pages are still public and are the
// source here:
//   /user/show/{id}               favorite books and shelf counts
//   /user/delayable_user_show/{id} recent updates (ratings, shelvings)
// Both are HTML, parsed with regexes the same way the RSS feeds are. The
// public profile shows a window, not the whole library: the favorites
// shelf and roughly the last ten updates.

import { decodeEntities } from "./feeds"

export const GOODREADS_USER_ID = "82596574"
export const GOODREADS_PROFILE_URL = `https://www.goodreads.com/user/show/${GOODREADS_USER_ID}-meet`
export const GOODREADS_UPDATES_URL = `https://www.goodreads.com/user/delayable_user_show/${GOODREADS_USER_ID}`
const ORIGIN = "https://www.goodreads.com"

export interface Book {
  id: string
  title: string
  author: string | null
  url: string
  cover_url: string | null
}

export interface Shelf {
  name: string
  count: number
}

export interface Update {
  id: string
  action: "rated" | "reviewed" | "shelved" | "reading" | "finished" | "other"
  shelf: string | null
  rating: number | null
  review: string | null
  occurred_on: string | null // calendar date; Goodreads gives no timezone
  book: Book
  url: string | null
}

export interface Library {
  favorites: Book[]
  shelves: Shelf[]
  updates: Update[]
}

// Goodreads' star titles, 1 to 5.
const RATINGS: Record<string, number> = {
  "did not like it": 1,
  "it was ok": 2,
  "liked it": 3,
  "really liked it": 4,
  "it was amazing": 5,
}

function text(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
}

function absolute(href: string): string {
  return href.startsWith("http") ? href : ORIGIN + href
}

function bookId(href: string): string {
  return href.match(/\/book\/show\/(\d+)/)?.[1] ?? ""
}

// Covers come as thumbnails (._SY75_.jpg). Dropping the size suffix gives
// the full image.
function fullCover(src: string | undefined): string | null {
  return src ? src.replace(/\._S[XY]\d+_\./, ".") : null
}

// "Bird by Bird by Anne Lamott" -> title and author. The alt text is the only
// place favorites carry the author.
function splitAlt(alt: string): { title: string; author: string | null } {
  const at = alt.lastIndexOf(" by ")
  return at > 0 ? { title: alt.slice(0, at), author: alt.slice(at + 4) } : { title: alt, author: null }
}

export function parseProfile(html: string): { favorites: Book[]; shelves: Shelf[] } {
  const favorites: Book[] = []
  const featured = html.match(/<div id="featured_shelf"[\s\S]*?<div class="imgGrid"[^>]*>([\s\S]*?)<\/div>/)
  if (featured) {
    for (const m of featured[1].matchAll(/<a href="([^"]*\/book\/show\/[^"]*)"><img alt="([^"]*)"[^>]*src="([^"]*)"/g)) {
      const { title, author } = splitAlt(decodeEntities(m[2]))
      favorites.push({ id: bookId(m[1]), title, author, url: absolute(m[1]), cover_url: fullCover(m[3]) })
    }
  }
  const shelves: Shelf[] = []
  for (const m of html.matchAll(/class="actionLinkLite userShowPageShelfListItem"[^>]*>\s*([^<]*?)(?:&lrm;|‎)?\s*\((\d+)\)\s*<\/a>/g)) {
    shelves.push({ name: decodeEntities(m[1].trim()), count: Number(m[2]) })
  }
  return { favorites, shelves }
}

const MONTHS: Record<string, string> = {
  January: "01", February: "02", March: "03", April: "04", May: "05", June: "06",
  July: "07", August: "08", September: "09", October: "10", November: "11", December: "12",
}

// "December 12, 2026 02:56" -> "2026-12-12"
function dateOn(stamp: string | undefined): string | null {
  const m = stamp?.match(/^(\w+) (\d{1,2}), (\d{4})/)
  if (!m || !MONTHS[m[1]]) return null
  return `${m[3]}-${MONTHS[m[1]]}-${m[2].padStart(2, "0")}`
}

function classify(action: string): { action: Update["action"]; shelf: string | null } {
  const a = action.toLowerCase()
  if (a.includes("wants to read")) return { action: "shelved", shelf: "to-read" }
  if (a.includes("currently reading") || a.includes("started reading") || a.includes("is on page") || a.includes("% done")) return { action: "reading", shelf: "currently-reading" }
  if (a.includes("finished reading") || a.includes("has read")) return { action: "finished", shelf: "read" }
  if (a.includes("reviewed")) return { action: "reviewed", shelf: "read" }
  if (a.includes("rated")) return { action: "rated", shelf: "read" }
  const added = a.match(/added .* to (?:his|her|their) ([\w-]+) shelf/)
  if (added) return { action: "shelved", shelf: added[1] }
  return { action: "other", shelf: null }
}

export function parseUpdates(html: string): Update[] {
  const out: Update[] = []
  for (const m of html.matchAll(/<tr class='update' data-timestamp='([^']*)' id='update_(\d+)'>([\s\S]*?)(?=<tr class='update'|$)/g)) {
    const [, stamp, id, block] = m
    const actionHtml = block.match(/<div class='updateAction'>([\s\S]*?)<\/div>/)?.[1] ?? ""
    const stars = actionHtml.match(/class="\s*staticStars[^"]*" title="([^"]*)"/)?.[1]
    const actionText = text(actionHtml.replace(/<span class="\s*staticStars[\s\S]*?<\/span>\s*<\/span>/, ""))
    const title = block.match(/<a class="bookTitle" href="([^"]*)">([\s\S]*?)<\/a>/)
    if (!title) continue
    const author = block.match(/<a class="authorName" href="[^"]*">([\s\S]*?)<\/a>/)?.[1]
    const cover = block.match(/<img alt="[^"]*" title="[^"]*" src="([^"]*)"/)?.[1]
    const reviewHtml = block.match(/<div class='(?:reviewText|updateReview)[^']*'[^>]*>([\s\S]*?)<\/div>/)?.[1]
    const link = block.match(/class="updatedTimestamp"[^>]*href="([^"]*)"/)?.[1]
    const kind = classify(actionText)
    out.push({
      id,
      action: kind.action,
      shelf: kind.shelf,
      rating: stars ? RATINGS[stars] ?? null : null,
      review: reviewHtml ? text(reviewHtml) || null : null,
      occurred_on: dateOn(stamp),
      book: {
        id: bookId(title[1]),
        title: text(title[2]),
        author: author ? text(author).replace(/\s+/g, " ") : null,
        url: absolute(title[1]),
        cover_url: fullCover(cover),
      },
      url: link ? absolute(link) : null,
    })
  }
  return out
}

// ─── Fetching ────────────────────────────────────────────────────────────────

const TTL_MS = 15 * 60_000
let memo: { key: string; at: number; value: Promise<Library> } | null = null

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; apis.meetgor.com; +https://apis.meetgor.com)", accept: "text/html" },
    cf: { cacheTtl: 900, cacheEverything: true },
  } as RequestInit)
  if (!res.ok) throw new Error(`Goodreads returned ${res.status}`)
  return res.text()
}

export function loadLibrary(profileUrl: string, updatesUrl: string): Promise<Library> {
  const key = `${profileUrl} ${updatesUrl}`
  if (memo && memo.key === key && Date.now() - memo.at < TTL_MS) return memo.value
  // Updates are a bonus: if that page fails, favorites and shelves still answer.
  const value = Promise.all([fetchHtml(profileUrl), fetchHtml(updatesUrl).catch(() => "")]).then(([profile, updates]) => {
    const { favorites, shelves } = parseProfile(profile)
    if (!favorites.length && !shelves.length) throw new Error("the Goodreads profile page had no shelves; its layout may have changed")
    return { favorites, shelves, updates: parseUpdates(updates) }
  })
  memo = { key, at: Date.now(), value }
  value.catch(() => (memo = null))
  return value
}

// Tests swap upstream URLs between runs.
export function resetLibraryCache(): void {
  memo = null
}
