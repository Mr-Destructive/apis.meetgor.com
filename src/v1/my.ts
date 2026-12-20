import librarySnapshot from "../../data/goodreads-library.json"
import { requireRefreshToken } from "../lib/auth"
import { upstreams } from "../lib/env"
import { HttpError, Params, encodeCursor, json, list, notFound, paginate, readJson, type Ctx, type Router } from "../lib/http"
import { loadFeedOr502, toBlogItem, type BlogItem } from "../sources/feeds"
import {
  countNewsletter,
  getNewsletter,
  listNewsletter,
  newsletterSlug,
  newsletterStats,
  refreshNewsletter,
  type NewsletterRow,
} from "../sources/newsletter"
import { loadLibrary, type Book, type Library } from "../sources/goodreads"
import { PROFILE, getBlogrollLinks, getSocialLinks, thoughtsUnavailable } from "../sources/profile"
import { groupIndex, iso, pick, type GroupInfo } from "./common"

// ─── Blog posts and links ────────────────────────────────────────────────────

const POST_FIELDS = ["slug", "title", "url", "section", "published_at", "summary", "tags", "content"] as const
const DEFAULT_FIELDS = POST_FIELDS.filter(f => f !== "content")
const SEARCH_IN = ["title", "summary", "content"] as const
const SECTIONS = ["posts", "links", "thoughts", "newsletter", "other"] as const

export interface Post {
  slug: string
  title: string
  url: string
  section: string
  published_at: string | null
  summary: string
  tags: string[]
  content: string
}

function toPost(item: BlogItem): Post {
  return {
    slug: item.slug,
    title: item.title,
    url: item.link,
    section: item.section,
    published_at: iso(item.pub_date),
    summary: item.description,
    tags: item.categories,
    content: item.content,
  }
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ")
}

async function loadPosts(ctx: Ctx, which: "blog" | "links"): Promise<Post[]> {
  const up = upstreams(ctx.env)
  const items = which === "blog" ? await loadFeedOr502(up.blogRss, "blog") : await loadFeedOr502(up.linksRss, "links")
  return items.map(toBlogItem).map(toPost)
}

function searchPosts(which: "blog" | "links") {
  return async (ctx: Ctx): Promise<Response> => {
    const p = Params.from(ctx)
    const q = p.string("q", { max: 500 })
    const match = p.oneOf("match", ["all", "any"] as const) ?? "all"
    const searchIn = p.list("in", { allowed: SEARCH_IN }) ?? ["title", "summary"]
    const section = which === "blog" ? p.oneOf("section", SECTIONS) : undefined
    const tags = which === "blog" ? p.list("tag", { max: 10 }) : undefined
    const from = p.date("from")
    const to = p.date("to")
    const sort = p.sort("sort", ["published_at", "title"] as const, "-published_at")
    const fields = p.list("fields", { allowed: POST_FIELDS })
    const page = p.page()
    p.done()
    if (from !== undefined && to !== undefined && from > to) {
      throw new HttpError(422, "invalid-parameters", "from must not be after to", { errors: [{ name: "from", reason: "must not be after to" }] })
    }

    let posts = await loadPosts(ctx, which)

    if (tags) {
      if (!posts.some(post => post.tags.length > 0)) {
        throw new HttpError(503, "source-unavailable", "The blog feed does not publish categories yet, so posts cannot be filtered by tag.")
      }
      const wanted = tags.map(t => t.toLowerCase())
      posts = posts.filter(post => wanted.some(t => post.tags.includes(t)))
    }
    if (q) {
      const terms = norm(q).split(" ").filter(Boolean)
      const hay = (post: Post) => norm(searchIn.map(f => post[f as keyof Post] as string).join(" "))
      posts = posts.filter(post => {
        const h = hay(post)
        return match === "all" ? terms.every(t => h.includes(t)) : terms.some(t => h.includes(t))
      })
    }
    if (section) posts = posts.filter(post => post.section === section)
    if (from !== undefined || to !== undefined) {
      posts = posts.filter(post => {
        const t = post.published_at ? Date.parse(post.published_at) : NaN
        if (Number.isNaN(t)) return false
        return (from === undefined || t >= from) && (to === undefined || t <= to)
      })
    }
    const dir = sort.desc ? -1 : 1
    posts = [...posts].sort((a, b) => dir * String(a[sort.field] ?? "").localeCompare(String(b[sort.field] ?? "")))

    const result = paginate(posts, page)
    const shown = fields ?? DEFAULT_FIELDS
    return list(ctx, { ...result, data: result.data.map(post => pick(post as unknown as Record<string, unknown>, shown)) }, {
      cache: "feed",
      equivalent: {
        q,
        match: q && match !== "all" ? match : undefined,
        in: q && searchIn.join(",") !== "title,summary" ? searchIn.join(",") : undefined,
        section,
        tag: tags?.join(","),
        from: p.string("from"),
        to: p.string("to"),
        sort: sort.raw !== "-published_at" ? sort.raw : undefined,
        fields: fields?.join(","),
        limit: page.limit !== 20 ? page.limit : undefined,
        cursor: p.string("cursor"),
      },
    })
  }
}

async function getPost(ctx: Ctx): Promise<Response> {
  const posts = await loadPosts(ctx, "blog")
  const post = posts.find(x => x.slug === ctx.params.slug)
  if (!post) throw notFound(`No blog post with slug ${ctx.params.slug}.`)
  return json(post, { cache: "feed" })
}

// ─── Newsletter ──────────────────────────────────────────────────────────────

function toIssue(row: NewsletterRow, withContent = false) {
  return {
    slug: newsletterSlug(row),
    title: row.title,
    url: row.link,
    published_at: iso(row.pub_date),
    summary: row.description ?? "",
    ...(withContent ? { content: row.content ?? "" } : {}),
  }
}

async function searchNewsletter(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const q = p.string("q", { max: 200 })
  const from = p.date("from")
  const to = p.date("to")
  const sort = p.sort("sort", ["published_at", "title"] as const, "-published_at")
  const page = p.page()
  p.done()

  const db = ctx.env.DB
  // First run on an empty database: fill it from RSS instead of answering empty.
  if ((await countNewsletter(db)) === 0) {
    try {
      await refreshNewsletter(db, upstreams(ctx.env).newsletterRss)
    } catch (err) {
      throw new HttpError(502, "upstream-unavailable", `The newsletter archive is empty and the feed could not be fetched: ${String(err)}`)
    }
  }
  const { total, rows } = await listNewsletter(db, { q, from, to, sort, limit: page.limit, offset: page.offset })
  const end = page.offset + page.limit
  return list(
    ctx,
    { data: rows.map(r => toIssue(r)), page: { limit: page.limit, total, next_cursor: end < total ? encodeCursor(end) : null } },
    {
      cache: "feed",
      equivalent: {
        q,
        from: p.string("from"),
        to: p.string("to"),
        sort: sort.raw !== "-published_at" ? sort.raw : undefined,
        limit: page.limit !== 20 ? page.limit : undefined,
        cursor: p.string("cursor"),
      },
    },
  )
}

async function getIssue(ctx: Ctx): Promise<Response> {
  const row = await getNewsletter(ctx.env.DB, ctx.params.slug)
  if (!row) throw notFound(`No newsletter issue with slug ${ctx.params.slug}.`)
  return json(toIssue(row, true), { cache: "feed" })
}

async function stats(ctx: Ctx): Promise<Response> {
  const s = await newsletterStats(ctx.env.DB)
  return json({ total: s.total, earliest_at: iso(s.earliest), latest_at: iso(s.latest) }, { cache: "feed" })
}

// Refresh writes to D1, so it is a POST and needs a token. The daily cron
// already refreshes; this is for forcing it after publishing an issue.
async function refresh(ctx: Ctx): Promise<Response> {
  await requireRefreshToken(ctx.req, ctx.env.REFRESH_TOKEN)
  await readJson(ctx.req, { optional: true })
  let items
  try {
    items = await refreshNewsletter(ctx.env.DB, upstreams(ctx.env).newsletterRss)
  } catch (err) {
    throw new HttpError(502, "upstream-unavailable", `The newsletter feed could not be fetched: ${String(err)}`)
  }
  return json({ fetched: items.length, total: await countNewsletter(ctx.env.DB), refreshed_at: new Date().toISOString() })
}

// ─── Static profile data ─────────────────────────────────────────────────────

function profile(): Response {
  return json(
    {
      ...PROFILE,
      links: {
        socials: "/v1/my/socials",
        blogs: "/v1/my/blogs",
        links: "/v1/my/links",
        newsletter: "/v1/my/newsletter",
        blogroll: "/v1/my/blogroll",
        books: "/v1/my/books",
      },
    },
    { cache: "static" },
  )
}

function socials(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const page = p.page({ maxLimit: 100 })
  p.done()
  return list(ctx, paginate(getSocialLinks(), page), { cache: "static" })
}

function blogroll(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const q = p.string("q")
  const page = p.page()
  p.done()
  let items = getBlogrollLinks().map(b => ({ name: b.name, site_url: b.site, feed_url: b.feed, source_url: b.source, note: b.note }))
  if (q) {
    const needle = norm(q)
    items = items.filter(b => norm([b.name, b.site_url, b.note].join(" ")).includes(needle))
  }
  return list(ctx, paginate(items, page), { cache: "static" })
}

// ─── Books (public Goodreads profile) ────────────────────────────────────────

// Goodreads shows a window of the library to signed-out visitors: the
// favorites shelf, shelf counts and recent activity. Every books response
// says so, so nobody mistakes it for the whole library.
const PROFILE_SOURCE = {
  name: "Goodreads public profile",
  url: "https://www.goodreads.com/user/show/82596574-meet",
  coverage: "Favorite books and recent activity only. Goodreads no longer offers shelf feeds, and full shelves need a sign-in.",
}
const SNAPSHOT_SOURCE = {
  name: "Goodreads library export",
  url: "https://www.goodreads.com/user/show/82596574-meet",
  coverage: `Full library as of ${(librarySnapshot as { exported_at: string | null }).exported_at ?? "the last import"}. Refreshed by the site owner from a Goodreads export.`,
}
const BOOKS_SOURCE = (librarySnapshot as { exported_at: string | null }).exported_at ? SNAPSHOT_SOURCE : PROFILE_SOURCE

// Set by scripts/import-goodreads.mjs from a Goodreads library export. When it
// is present the whole library is served from it, because the public profile
// is blocked for scripted clients.
const snapshot = librarySnapshot as unknown as Library & { exported_at: string | null; source: string }

async function library(ctx: Ctx): Promise<Library> {
  if (snapshot.exported_at) return snapshot
  const up = upstreams(ctx.env)
  try {
    return await loadLibrary(up.goodreadsProfile, up.goodreadsUpdates)
  } catch (err) {
    throw new HttpError(
      502,
      "upstream-unavailable",
      `Goodreads could not be read: ${err instanceof Error ? err.message : String(err)}. Goodreads blocks scripted reads, and the site owner has not yet imported a library export.`,
      { next_step: "Books need the site owner\u2019s Goodreads library export. Retry later, or use /v1/my/blogs and /v1/my/newsletter, which are live." },
    )
  }
}

interface BookEntry extends Book {
  shelf: string | null
  favorite: boolean
  rating: number | null
  updated_on: string | null
}

// Favorites plus every book in recent activity, one entry per book. The
// newest activity decides the shelf; a rating sticks once given.
function books(lib: Library): BookEntry[] {
  const byId = new Map<string, BookEntry>()
  for (const u of lib.updates) {
    const prev = byId.get(u.book.id)
    if (prev) {
      prev.rating ??= u.rating
      continue
    }
    byId.set(u.book.id, { ...u.book, shelf: u.shelf, favorite: false, rating: u.rating, updated_on: u.occurred_on })
  }
  for (const f of lib.favorites) {
    const prev = byId.get(f.id)
    if (prev) prev.favorite = true
    else byId.set(f.id, { ...f, shelf: "read", favorite: true, rating: null, updated_on: null })
  }
  return [...byId.values()]
}

const BOOK_SORTS = ["updated_on", "title", "rating"] as const

function compareNullsLast<T>(dir: number, key: (x: T) => string | number | null) {
  return (a: T, b: T) => {
    const x = key(a), y = key(b)
    if (x === null) return y === null ? 0 : 1
    if (y === null) return -1
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)))
  }
}

async function listBooks(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const shelf = p.list("shelf")?.map(s => s.toLowerCase())
  const favorite = p.boolean("favorite")
  const q = p.string("q", { max: 200 })
  const sort = p.sort("sort", BOOK_SORTS, "-updated_on")
  const page = p.page()
  p.done()

  let items = books(await library(ctx))
  if (shelf) items = items.filter(b => b.shelf !== null && shelf.includes(b.shelf))
  if (favorite !== undefined) items = items.filter(b => b.favorite === favorite)
  if (q) {
    const needle = norm(q)
    items = items.filter(b => norm(`${b.title} ${b.author ?? ""}`).includes(needle))
  }
  items.sort(compareNullsLast(sort.desc ? -1 : 1, b => (sort.field === "title" ? b.title.toLowerCase() : b[sort.field])))

  return list(ctx, paginate(items, page), {
    cache: "feed",
    extra: { source: BOOKS_SOURCE },
    equivalent: {
      shelf: shelf?.join(","),
      favorite,
      q,
      sort: sort.raw !== "-updated_on" ? sort.raw : undefined,
      limit: page.limit !== 20 ? page.limit : undefined,
      cursor: p.string("cursor"),
    },
  })
}

async function listShelves(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const page = p.page()
  p.done()
  const lib = await library(ctx)
  const items = lib.shelves.map(s => ({ name: s.name, book_count: s.count, links: { books: `/v1/my/books?shelf=${encodeURIComponent(s.name)}` } }))
  return list(ctx, paginate(items, page), { cache: "feed", extra: { source: BOOKS_SOURCE } })
}

async function listReviews(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const minRating = p.integer("min_rating", { min: 1, max: 5 })
  const q = p.string("q", { max: 200 })
  const sort = p.sort("sort", ["reviewed_on", "rating"] as const, "-reviewed_on")
  const page = p.page()
  p.done()

  const lib = await library(ctx)
  let items = lib.updates
    .filter(u => u.rating !== null || u.review !== null)
    .map(u => ({ id: u.id, book: u.book, rating: u.rating, review: u.review, reviewed_on: u.occurred_on, url: u.url }))
  if (minRating !== undefined) items = items.filter(r => r.rating !== null && r.rating >= minRating)
  if (q) {
    const needle = norm(q)
    items = items.filter(r => norm(`${r.book.title} ${r.book.author ?? ""} ${r.review ?? ""}`).includes(needle))
  }
  items.sort(compareNullsLast(sort.desc ? -1 : 1, r => r[sort.field]))

  return list(ctx, paginate(items, page), {
    cache: "feed",
    extra: { source: BOOKS_SOURCE },
    equivalent: {
      min_rating: minRating,
      q,
      sort: sort.raw !== "-reviewed_on" ? sort.raw : undefined,
      limit: page.limit !== 20 ? page.limit : undefined,
      cursor: p.string("cursor"),
    },
  })
}

function unavailable(detail: string) {
  return () => {
    throw new HttpError(503, "source-unavailable", detail)
  }
}

export const myGroup: GroupInfo = {
  id: "my",
  category: "me",
  name: "My",
  description: "Meet Gor's profile, blog posts, links, newsletter, books, blogroll and socials.",
  resources: [
    { href: "/v1/my/profile", methods: ["GET"], description: "Name, handle and website" },
    { href: "/v1/my/socials", methods: ["GET"], description: "Social accounts" },
    { href: "/v1/my/blogs", methods: ["GET", "QUERY"], description: "Blog posts from RSS, searchable" },
    { href: "/v1/my/blogs/{slug}", methods: ["GET"], description: "One blog post with content" },
    { href: "/v1/my/links", methods: ["GET", "QUERY"], description: "Link posts from RSS, searchable" },
    { href: "/v1/my/newsletter", methods: ["GET", "QUERY"], description: "Newsletter archive" },
    { href: "/v1/my/newsletter/{slug}", methods: ["GET"], description: "One newsletter issue with content" },
    { href: "/v1/my/newsletter/stats", methods: ["GET"], description: "Archive size and date range" },
    { href: "/v1/my/blogroll", methods: ["GET"], description: "Curated feeds" },
    { href: "/v1/my/books", methods: ["GET"], description: "Favorite and recently shelved books from Goodreads" },
    { href: "/v1/my/books/shelves", methods: ["GET"], description: "Goodreads shelves with book counts" },
    { href: "/v1/my/books/reviews", methods: ["GET"], description: "Recent ratings and reviews" },
    { href: "/v1/my/thoughts", methods: ["GET"], description: "Unavailable: no thoughts feed" },
  ],
}

export function mountMy(r: Router): void {
  r.get("/v1/my", ctx => groupIndex(ctx, myGroup))
  r.get("/v1/my/profile", profile)
  r.get("/v1/my/socials", socials)
  r.get("/v1/my/blogroll", blogroll)
  r.read("/v1/my/blogs", searchPosts("blog"))
  r.get("/v1/my/blogs/:slug", getPost)
  r.read("/v1/my/links", searchPosts("links"))
  r.read("/v1/my/newsletter", searchNewsletter)
  r.get("/v1/my/newsletter/stats", stats)
  r.post("/v1/my/newsletter/refresh", refresh)
  r.get("/v1/my/newsletter/:slug", getIssue)
  r.get("/v1/my/books", listBooks)
  r.get("/v1/my/books/shelves", listShelves)
  r.get("/v1/my/books/reviews", listReviews)
  r.get("/v1/my/thoughts", unavailable(thoughtsUnavailable))
}
