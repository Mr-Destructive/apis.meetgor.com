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
import { PROFILE, booksUnavailable, getBlogrollLinks, getSocialLinks, thoughtsUnavailable } from "../sources/profile"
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
  const token = ctx.env.REFRESH_TOKEN
  if (!token) throw new HttpError(403, "forbidden", "Refresh is disabled on this deployment. The archive refreshes daily at 04:00 UTC.")
  if (ctx.req.headers.get("authorization") !== `Bearer ${token}`) {
    throw new HttpError(401, "unauthorized", "Send Authorization: Bearer <token>.", {}, { "www-authenticate": "Bearer" })
  }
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

function unavailable(detail: string) {
  return () => {
    throw new HttpError(503, "source-unavailable", detail)
  }
}

export const myGroup: GroupInfo = {
  id: "my",
  name: "My",
  description: "Meet Gor's profile, blog posts, links, newsletter, blogroll and socials.",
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
    { href: "/v1/my/books", methods: ["GET"], description: "Unavailable: Goodreads feed is gone" },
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
  r.get("/v1/my/books", unavailable(booksUnavailable))
  r.get("/v1/my/books/reviews", unavailable(booksUnavailable))
  r.get("/v1/my/thoughts", unavailable(thoughtsUnavailable))
}
