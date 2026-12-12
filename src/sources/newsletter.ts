import { fetchText, parseFeed, slugFromLink, toIsoDate, type FeedItem } from "./feeds"

// Newsletter issues are mirrored from RSS into D1 (table newsletter_items) by
// the daily cron, so reads do not depend on the feed being up.

export interface NewsletterRow {
  id: number
  title: string
  link: string
  description: string | null
  content?: string | null
  type: string | null
  pub_date: string
}

export async function refreshNewsletter(db: D1Database, rssUrl: string): Promise<FeedItem[]> {
  const items = parseFeed(await fetchText(rssUrl))
  const stmt = db.prepare(
    `INSERT INTO newsletter_items (title, link, description, content, type, pub_date)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(link) DO UPDATE SET
       title = excluded.title,
       description = excluded.description,
       content = excluded.content,
       type = excluded.type,
       pub_date = excluded.pub_date`,
  )
  const batch = items.map(item =>
    stmt.bind(item.title, item.link, item.description, item.content, item.type, toIsoDate(item.pub_date)),
  )
  if (batch.length > 0) await db.batch(batch)
  return items
}

export interface NewsletterFilter {
  q?: string
  from?: number
  to?: number
  sort: { field: "published_at" | "title"; desc: boolean }
  limit: number
  offset: number
}

// Treat user text literally in LIKE: % and _ are wildcards otherwise.
export function likeLiteral(s: string): string {
  return s.replace(/[\\%_]/g, c => `\\${c}`)
}

const SORT_COLUMN = { published_at: "pub_date", title: "title" } as const

export async function listNewsletter(db: D1Database, f: NewsletterFilter): Promise<{ total: number; rows: NewsletterRow[] }> {
  const where: string[] = []
  const binds: (string | number)[] = []
  if (f.q) {
    where.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')")
    const pattern = `%${likeLiteral(f.q)}%`
    binds.push(pattern, pattern)
  }
  if (f.from !== undefined) {
    where.push("pub_date >= ?")
    binds.push(new Date(f.from).toISOString())
  }
  if (f.to !== undefined) {
    where.push("pub_date <= ?")
    binds.push(new Date(f.to).toISOString())
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : ""
  const order = `${SORT_COLUMN[f.sort.field]} ${f.sort.desc ? "DESC" : "ASC"}, id ASC`
  const total = await db.prepare(`SELECT COUNT(*) AS n FROM newsletter_items ${clause}`).bind(...binds).first<number>("n")
  const { results } = await db
    .prepare(`SELECT id, title, link, description, type, pub_date FROM newsletter_items ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...binds, f.limit, f.offset)
    .all<NewsletterRow>()
  return { total: total ?? 0, rows: results }
}

export async function countNewsletter(db: D1Database): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM newsletter_items").first<number>("n")) ?? 0
}

export async function getNewsletter(db: D1Database, slug: string): Promise<NewsletterRow | null> {
  // Match the last path segment exactly, not as a suffix of a longer slug.
  return db
    .prepare("SELECT * FROM newsletter_items WHERE link = ? OR link LIKE ? ESCAPE '\\' OR link LIKE ? ESCAPE '\\' LIMIT 1")
    .bind(slug, `%/${likeLiteral(slug)}`, `%/${likeLiteral(slug)}/`)
    .first<NewsletterRow>()
}

export async function newsletterStats(db: D1Database): Promise<{ total: number; earliest: string | null; latest: string | null }> {
  const row = await db
    .prepare("SELECT COUNT(*) AS total, MIN(pub_date) AS earliest, MAX(pub_date) AS latest FROM newsletter_items")
    .first<{ total: number; earliest: string | null; latest: string | null }>()
  return row ?? { total: 0, earliest: null, latest: null }
}

export function newsletterSlug(row: { link: string }): string {
  return slugFromLink(row.link)
}

export { toIsoDate }
