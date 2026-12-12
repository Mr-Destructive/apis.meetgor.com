// Pre-v1 routes. They keep their original response shapes so existing
// clients do not break; new work goes into src/v1. The entry point adds
// Deprecation and successor-version Link headers to everything served here.
import { handleTokenomics } from "../tokenomics"
import { handleTicTacToe } from "../games/tic-tac-toe"
import { handleChess } from "../games/chess"
import { handleRockPaperScissors } from "../games/rock-paper-scissors"
import { handleHandyCricket } from "../games/handy-cricket"
import { handleVirtualFight } from "../games/virtual-fight"
import { handleLlamaline } from "../llamaline"
import { handleDoclet } from "../doclet"
import { handleQuiz } from "../quiz"
import { handleFlights } from "../flights"
import { scalarHtml } from "../openapi/docs"
import { requireRefreshToken } from "../lib/auth"
import { upstreams, type Env } from "../lib/env"
import { problemResponse } from "../lib/http"
import { loadFeed, toBlogItem, type BlogItem } from "../sources/feeds"
import { likeLiteral, refreshNewsletter } from "../sources/newsletter"
import { booksUnavailable, getBlogrollLinks, getSocialLinks, thoughtsUnavailable } from "../sources/profile"

interface ApiEntry {
  name: string
  description: string
  path: string
  endpoints: string[]
}

interface NewsletterItem {
  id?: number
  title: string
  link: string
  description: string
  content: string
  type: string
  pub_date: string
}

interface NewsletterListParams {
  limit: number
  offset: number
  search: string | null
  sort: string
  order: string
}

interface ListParams {
  limit: number
  offset: number
  search: string | null
}

interface BlogQuery {
  search?: string | {
    query: string
    mode?: "all" | "any"
    fields?: ("title" | "description" | "content")[]
  }
  section?: "thoughts" | "links" | "posts" | "other"
  date?: {
    from?: string
    to?: string
  }
  sort?: {
    field: "pub_date" | "title"
    order?: "asc" | "desc"
  }
  limit?: number
  offset?: number
  fields?: ("title" | "link" | "content" | "description" | "pub_date" | "slug" | "section")[]
}

export const apis: ApiEntry[] = [
  {
    name: "My API",
    description: "Personal info, books, blog, newsletter, socials, and blogroll",
    path: "/my",
    endpoints: [
      "/my",
      "/my/books",
      "/my/books/reviews",
      "/my/thoughts",
      "/my/links",
      "/my/blogs",
      "/my/blogroll",
      "/my/socials",
      "/my/newsletter",
      "/my/docs",
    ],
  },
  {
    name: "Games API",
    description: "Game-related endpoints",
    path: "/games",
    endpoints: ["/games", "/games/tic-tac-toe", "/games/chess", "/games/rock-paper-scissors", "/games/handy-cricket", "/games/virtual-fight", "/games/docs"],
  },
  {
    name: "Quiz API",
    description: "Quiz with predefined topics",
    path: "/quiz",
    endpoints: ["/quiz", "/quiz/{topic}", "/quiz/{topic}/submit", "/quiz/docs"],
  },
  {
    name: "Llamaline API",
    description: "AI model timeline and observatory",
    path: "/llamaline/v1",
    endpoints: [
      "/llamaline/v1/providers",
      "/llamaline/v1/models",
      "/llamaline/v1/timeline",
      "/llamaline/docs",
    ],
  },
  {
    name: "Doclet API",
    description: "Document toolkit for files",
    path: "/doclet/v1",
    endpoints: [
      "/doclet",
      "/doclet/v1/capabilities",
      "/doclet/v1/inspect",
      "/doclet/v1/operate",
      "/doclet/v1/merge",
      "/doclet/docs",
    ],
  },
  {
    name: "Flight Observatory",
    description: "Live flight data from OpenSky Network queried via the HTTP QUERY method (RFC 10008)",
    path: "/flights",
    endpoints: [
      "/flights",
      "/flights/docs",
    ],
  },
  {
    name: "Tokenomics API",
    description: "LLM pricing, cost estimation, and model comparison across providers",
    path: "/tokenomics/v1",
    endpoints: [
      "/tokenomics/v1/providers",
      "/tokenomics/v1/models",
      "/tokenomics/v1/models/{modelId}/pricing",
      "/tokenomics/v1/estimate",
      "/tokenomics/v1/compare",
      "/tokenomics/v1/cheapest",
      "/tokenomics/docs",
    ],
  },
]

const ALLOWED_SORTS = ["pub_date", "title", "id"]
const ALLOWED_ORDERS = ["asc", "desc"]
const BLOG_SORT_FIELDS = ["pub_date", "title"]
const BLOG_QUERY_FIELDS = ["title", "link", "content", "description", "pub_date", "slug", "section"]
const BLOG_SEARCH_FIELDS = ["title", "description", "content"]

function normalizeSearchText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim()
}

function parseListQuery(url: URL): ListParams {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "10") || 10, 1), 50)
  const offset = Math.max(parseInt(url.searchParams.get("offset") || "0") || 0, 0)
  const search = url.searchParams.get("search")
  return { limit, offset, search }
}

function matchesText(fields: string[], search: string | null): boolean {
  if (!search) return true
  const needle = normalizeSearchText(search)
  return fields.some(field => normalizeSearchText(field).includes(needle))
}

function matchesBlogQuery(item: BlogItem, q: BlogQuery): boolean {
  if (q.search) {
    const searchFields = typeof q.search === "object" && q.search.fields
      ? q.search.fields
      : BLOG_SEARCH_FIELDS
    const rawQuery = typeof q.search === "string" ? q.search : q.search.query
    const mode = typeof q.search === "object" && q.search.mode
      ? q.search.mode
      : "all"
    const terms = rawQuery
      .split(/\s+/)
      .filter(Boolean)
      .map(normalizeSearchText)

    if (terms.length === 0) return false

    const match = mode === "all"
      ? terms.every(term => searchFields.some(field => normalizeSearchText(String(item[field as keyof BlogItem])).includes(term)))
      : terms.some(term => searchFields.some(field => normalizeSearchText(String(item[field as keyof BlogItem])).includes(term)))

    if (!match) return false
  }

  if (q.section && item.section !== q.section) return false

  if (q.date) {
    const itemDate = new Date(item.pub_date)
    if (q.date.from && itemDate < new Date(q.date.from)) return false
    if (q.date.to && itemDate > new Date(q.date.to)) return false
  }

  return true
}

function legacyItem({ categories: _, ...item }: BlogItem) {
  return item
}

function paginate<T>(items: T[], limit: number, offset: number): T[] {
  return items.slice(offset, offset + limit)
}

async function fetchMeetGorPosts(env: Env): Promise<BlogItem[]> {
  return (await loadFeed(upstreams(env).blogRss)).map(toBlogItem)
}

async function handleLinks(url: URL, env: Env): Promise<Response> {
  const section = "links"
  const { limit, offset, search } = parseListQuery(url)
  const posts = (await loadFeed(upstreams(env).linksRss)).map(toBlogItem)
  const filtered = posts.filter(item => item.section === section && matchesText([item.title, item.description, item.content], search))
  const items = paginate(filtered, limit, offset).map(legacyItem)

  return Response.json({
    section,
    total: filtered.length,
    limit,
    offset,
    items,
  })
}

async function handleAllBlogPosts(url: URL, env: Env): Promise<Response> {
  const { limit, offset, search } = parseListQuery(url)
  const posts = await fetchMeetGorPosts(env)
  const filtered = posts.filter(item => matchesText([item.title, item.description, item.content], search))
  const items = paginate(filtered, limit, offset).map(legacyItem)

  return Response.json({
    total: filtered.length,
    limit,
    offset,
    items,
  })
}

async function handleBlogQuery(request: Request, env: Env): Promise<Response> {
  const contentType = request.headers.get("Content-Type") || ""

  if (!contentType.includes("application/json")) {
    return Response.json(
      { error: "Content-Type must be application/json" },
      {
        status: 415,
        headers: { "Accept-Query": "application/json" },
      }
    )
  }

  let query: BlogQuery
  try {
    query = await request.json()
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON" },
      { status: 400 }
    )
  }

  if (typeof query !== "object" || query === null || Object.keys(query).length === 0) {
    return Response.json(
      { error: "Query body must be a non-empty JSON object" },
      { status: 422 }
    )
  }

  if (query.limit !== undefined) {
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100) {
      return Response.json(
        { error: "limit must be an integer between 1 and 100" },
        { status: 422 }
      )
    }
  }

  if (query.offset !== undefined) {
    if (!Number.isInteger(query.offset) || query.offset < 0) {
      return Response.json(
        { error: "offset must be a non-negative integer" },
        { status: 422 }
      )
    }
  }

  if (query.sort) {
    const { field, order } = query.sort
    if (!BLOG_SORT_FIELDS.includes(field)) {
      return Response.json(
        { error: `sort.field must be one of: ${BLOG_SORT_FIELDS.join(", ")}` },
        { status: 422 }
      )
    }
    if (order && !ALLOWED_ORDERS.includes(order)) {
      return Response.json(
        { error: `sort.order must be one of: ${ALLOWED_ORDERS.join(", ")}` },
        { status: 422 }
      )
    }
  }

  if (query.fields) {
    const invalid = query.fields.filter(f => !BLOG_QUERY_FIELDS.includes(f))
    if (invalid.length > 0) {
      return Response.json(
        { error: `Invalid fields: ${invalid.join(", ")}. Allowed: ${BLOG_QUERY_FIELDS.join(", ")}` },
        { status: 422 }
      )
    }
  }

  if (query.date) {
    const { from, to } = query.date
    if (from && isNaN(Date.parse(from))) {
      return Response.json({ error: "date.from is not a valid date string" }, { status: 422 })
    }
    if (to && isNaN(Date.parse(to))) {
      return Response.json({ error: "date.to is not a valid date string" }, { status: 422 })
    }
    if (from && to && new Date(from) > new Date(to)) {
      return Response.json({ error: "date.from must be before date.to" }, { status: 422 })
    }
  }

  const posts = await fetchMeetGorPosts(env)
  let filtered = posts.filter(item => matchesBlogQuery(item, query))

  if (query.sort) {
    const { field, order = "desc" } = query.sort
    const multiplier = order === "asc" ? 1 : -1
    filtered = [...filtered].sort((a, b) => {
      const aVal = a[field as keyof BlogItem]
      const bVal = b[field as keyof BlogItem]
      return String(aVal).localeCompare(String(bVal)) * multiplier
    })
  }

  const limit = query.limit ?? 10
  const offset = query.offset ?? 0
  const paginated = paginate(filtered, limit, offset)

  const selectedFields = query.fields
  const items = selectedFields
    ? paginated.map(item => {
        const projected: Record<string, unknown> = {}
        for (const field of selectedFields) {
          projected[field] = (item as unknown as Record<string, unknown>)[field]
        }
        return projected
      })
    : paginated.map(legacyItem)

  return Response.json(
    {
      total: filtered.length,
      limit,
      offset,
      items,
    },
    {
      headers: {
        "Accept-Query": "application/json",
        "Content-Type": "application/json",
      },
    }
  )
}

async function handleBlogroll(url: URL): Promise<Response> {
  const { limit, offset, search } = parseListQuery(url)
  const entries = getBlogrollLinks()
  const filtered = entries.filter(item => matchesText([item.name, item.site, item.feed, item.note], search))
  const items = paginate(filtered, limit, offset)

  return Response.json({
    name: "Blogroll",
    description: "Curated RSS feeds selected from the links I actually read and like",
    total: filtered.length,
    limit,
    offset,
    items,
  })
}

function parseListParams(url: URL): NewsletterListParams {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "10") || 10, 1), 50)
  const offset = Math.max(parseInt(url.searchParams.get("offset") || "0") || 0, 0)
  const search = url.searchParams.get("search")
  let sort = url.searchParams.get("sort") || "pub_date"
  let order = url.searchParams.get("order") || "desc"

  if (!ALLOWED_SORTS.includes(sort)) sort = "pub_date"
  if (!ALLOWED_ORDERS.includes(order.toLowerCase())) order = "desc"

  return { limit, offset, search, sort, order }
}

function getSlugFromLink(link: string): string {
  const parts = link.replace(/\/$/, "").split("/")
  return parts[parts.length - 1]
}

async function handleNewsletterList(url: URL, db: D1Database, env: Env): Promise<Response> {
  const { limit, offset, search, sort, order } = parseListParams(url)
  const conditions: string[] = []
  const bindParams: (string | number)[] = []

  if (search) {
    conditions.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')")
    const pattern = `%${likeLiteral(search)}%`
    bindParams.push(pattern, pattern)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""
  const orderClause = `${sort} ${order.toUpperCase()}`

  const [{ total }] = (await db.prepare(
    `SELECT COUNT(*) as total FROM newsletter_items ${where}`
  ).bind(...bindParams).all<{ total: number }>()).results

  const { results: items } = await db.prepare(
    `SELECT id, title, link, description, type, pub_date FROM newsletter_items ${where} ORDER BY ${orderClause} LIMIT ? OFFSET ?`
  ).bind(...bindParams, limit, offset).all<NewsletterItem>()

  if (items.length === 0 && !search && offset === 0) {
    await refreshNewsletter(db, upstreams(env).newsletterRss)

    const { results: fresh } = await db.prepare(
      `SELECT id, title, link, description, type, pub_date FROM newsletter_items ORDER BY ${orderClause} LIMIT ? OFFSET ?`
    ).bind(limit, offset).all<NewsletterItem>()

    const refreshedTotal = await db.prepare("SELECT COUNT(*) AS n FROM newsletter_items").first<number>("n")
    return Response.json({
      total: refreshedTotal ?? fresh.length,
      limit,
      offset,
      items: fresh.map(item => ({ ...item, slug: getSlugFromLink(item.link) })),
    })
  }

  return Response.json({
    total,
    limit,
    offset,
    items: items.map(item => ({ ...item, slug: getSlugFromLink(item.link) })),
  })
}

async function handleNewsletterSingle(pathSegments: string[], db: D1Database): Promise<Response> {
  const slug = pathSegments.join("/")

  const linkPattern = `%/${likeLiteral(slug)}`
  const { results } = await db.prepare(
    `SELECT * FROM newsletter_items WHERE link LIKE ? ESCAPE '\\' LIMIT 1`
  ).bind(linkPattern).all<NewsletterItem>()

  if (results.length === 0) {
    return Response.json({ error: "Newsletter not found" }, { status: 404 })
  }

  const item = results[0]
  return Response.json({ item: { ...item, slug: getSlugFromLink(item.link) } })
}

// Each refresh is an upstream fetch plus one D1 write per feed item, so it
// needs the same bearer token as POST /v1/my/newsletter/refresh.
async function handleNewsletterRefresh(request: Request, db: D1Database, env: Env): Promise<Response> {
  await requireRefreshToken(request, env.REFRESH_TOKEN)
  const items = await refreshNewsletter(db, upstreams(env).newsletterRss)
  return Response.json({ message: "Newsletter refreshed", count: items.length })
}

async function handleNewsletterStats(db: D1Database): Promise<Response> {
  const stats = await db.prepare(
    `SELECT 
       COUNT(*) as total,
       MIN(pub_date) as earliest,
       MAX(pub_date) as latest
     FROM newsletter_items`
  ).first()

  return Response.json({ stats })
}

async function handleNewsletter(request: Request, url: URL, db: D1Database, env: Env): Promise<Response> {
  const path = url.pathname.replace(/\/$/, "")
  const basePath = "/my/newsletter"

  if (path === basePath) {
    return handleNewsletterList(url, db, env)
  }

  const rest = path.slice(basePath.length + 1)
  const segments = rest.split("/")

  if (rest === "refresh") {
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed. Use POST." }, { status: 405 })
    }
    return handleNewsletterRefresh(request, db, env)
  }

  if (rest === "stats") {
    return handleNewsletterStats(db)
  }

  return handleNewsletterSingle(segments, db)
}

function handleRoot(): Response {
  return Response.json({
    name: "apis.meetgor.com",
    version: "1.0.0",
    v1: "/v1",
    apis,
  })
}

function handleMy(): Response {
  const blogroll = getBlogrollLinks()
  return Response.json({
    name: "My API",
    description: "Personal information, reading lists, blog feeds, social links, and a blogroll",
    endpoints: [
      { path: "/my", description: "This info" },
      { path: "/my/books", description: "Goodreads shelf data" },
      { path: "/my/books/reviews", description: "Goodreads reviews" },
      { path: "/my/thoughts", description: "Thought posts from RSS" },
      { path: "/my/links", description: "Link posts from RSS" },
      { path: "/my/blogs", description: "All blog posts from RSS (GET for simple, QUERY for rich filters)" },
      { path: "QUERY /my/blogs", description: "Rich blog search with QUERY method (RFC 10008)" },
      { path: "/my/blogroll", description: "Curated RSS blogroll" },
      { path: "/my/socials", description: "Social link tree" },
      { path: "/my/newsletter", description: "Newsletter archive from RSS" },
      { path: "/my/newsletter/<slug>", description: "Get single newsletter by slug" },
      { path: "/my/newsletter/stats", description: "Newsletter stats" },
      { path: "POST /my/newsletter/refresh", description: "Re-fetch RSS feed" },
      { path: "/my/docs", description: "API documentation" },
    ],
    info: {
      name: "Meet Gor",
      handle: "@meetgor",
      website: "https://meetgor.com",
    },
    blogroll: {
      total: blogroll.length,
      items: blogroll,
    },
  })
}

function handleGames(): Response {
  return Response.json({
    name: "Games API",
    description: "Game-related endpoints",
    endpoints: [
      { path: "/games", description: "List games" },
      { path: "/games/tic-tac-toe", description: "Play tic-tac-toe" },
      { path: "/games/chess", description: "Play chess" },
      { path: "/games/rock-paper-scissors", description: "Play rock paper scissors" },
      { path: "/games/handy-cricket", description: "Play hand cricket" },
      { path: "/games/virtual-fight", description: "Fight robot AI" },
      { path: "/games/docs", description: "API documentation" },
    ],
    games: [
      { name: "Tic Tac Toe", path: "/games/tic-tac-toe", description: "Play tic-tac-toe via API" },
      { name: "Chess", path: "/games/chess", description: "Play chess with FEN notation" },
      { name: "Rock Paper Scissors", path: "/games/rock-paper-scissors", description: "Play rock paper scissors against computer" },
      { name: "Handy Cricket", path: "/games/handy-cricket", description: "Play hand cricket against computer" },
      { name: "Virtual Fight", path: "/games/virtual-fight", description: "Fight robot AI with diverse characters" },
    ],
  })
}

function serveDocs(title: string, specUrl: string): Response {
  return new Response(scalarHtml(title, specUrl), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  })
}

// Pre-v1 routes. Returns null when the path is not a legacy route.
export async function handleLegacy(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url)
  const pathname = url.pathname

  if (pathname === "/") return handleRoot()
  if (pathname === "/docs" || pathname === "/docs/legacy") return serveDocs("apis.meetgor.com", "/docs/openapi.yaml")

  if (pathname === "/my") return handleMy()
  if (pathname === "/my/docs") return serveDocs("My API", "/my/docs/openapi.yaml")
  if (pathname.startsWith("/my/newsletter")) {
    if (pathname === "/my/newsletter/docs") return serveDocs("Newsletter API", "/my/newsletter/docs/openapi.yaml")
    return handleNewsletter(request, url, env.DB, env)
  }
  // Goodreads stopped serving the shelf feed (404), and the blog has no
  // thoughts feed. Say so instead of returning empty lists.
  if (pathname === "/my/books" || pathname === "/my/books/reviews") {
    return problemResponse(503, "source-unavailable", booksUnavailable)
  }
  if (pathname === "/my/thoughts") {
    return problemResponse(503, "source-unavailable", thoughtsUnavailable)
  }
  if (pathname === "/my/links") {
    return handleLinks(url, env)
  }
  if (pathname === "/my/blogs") {
    if (request.method === "GET") return handleAllBlogPosts(url, env)
    if (request.method === "QUERY") return handleBlogQuery(request, env)
    return Response.json({ error: "Method not allowed. Use GET or QUERY." }, { status: 405 })
  }
  if (pathname === "/my/blogroll") {
    return handleBlogroll(url)
  }
  if (pathname === "/my/socials") {
    return Response.json({
      name: "Meet Gor",
      tree: getSocialLinks(),
    })
  }

  if (pathname === "/games") return handleGames()
  if (pathname === "/games/docs") return serveDocs("Games API", "/games/docs/openapi.yaml")
  for (const [slug, title, handler] of GAME_ROUTES) {
    if (pathname === `/games/${slug}/docs`) return serveDocs(title, `/games/${slug}/docs/openapi.yaml`)
    if (pathname === `/games/${slug}`) return handler(request)
  }

  if (pathname === "/quiz" || pathname.startsWith("/quiz/")) {
    if (pathname === "/quiz/docs") return serveDocs("Quiz API", "/quiz/docs/openapi.yaml")
    return handleQuiz(request)
  }

  if (pathname === "/llamaline/docs") return serveDocs("Llamaline API", "/llamaline/docs/openapi.yaml")
  if (pathname.startsWith("/llamaline/")) return handleLlamaline(request, env)

  if (pathname === "/doclet/docs") return serveDocs("Doclet API", "/doclet/docs/openapi.yaml")
  // /doclet was advertised in the root index but only /doclet/v1 answered.
  if (pathname === "/doclet") return handleDoclet(new Request(new URL("/doclet/v1", url), request))
  if (pathname.startsWith("/doclet/")) return handleDoclet(request)

  if (pathname === "/flights") {
    if (request.method === "QUERY") return handleFlights(request, upstreams(env).flights)
    if (request.method === "GET") return Response.json({
      name: "Flight Observatory API",
      description: "Query live global flight data from the OpenSky Network via the HTTP QUERY method (RFC 10008).",
      usage: "Send a QUERY request with Content-Type: application/json and a JSON body of filters. See /flights/docs for full schema.",
      methods: ["QUERY"],
      docs: "/flights/docs",
    })
    return Response.json({ error: "Method not allowed. Use QUERY." }, { status: 405 })
  }
  if (pathname === "/flights/docs") return serveDocs("Flight Observatory", "/flights/docs/openapi.yaml")

  if (pathname === "/tokenomics/docs") return serveDocs("Tokenomics API", "/tokenomics/docs/openapi.yaml")
  if (pathname.startsWith("/tokenomics/")) return handleTokenomics(request, env)

  return null
}

const GAME_ROUTES: [string, string, (r: Request) => Promise<Response>][] = [
  ["tic-tac-toe", "Tic Tac Toe", handleTicTacToe],
  ["chess", "Chess", handleChess],
  ["rock-paper-scissors", "Rock Paper Scissors", handleRockPaperScissors],
  ["handy-cricket", "Handy Cricket", handleHandyCricket],
  ["virtual-fight", "Virtual Fight", handleVirtualFight],
]

// The v1 resource that replaces a legacy path, for the successor-version link.
export function legacySuccessor(pathname: string): string | null {
  const p = pathname.replace(/\/$/, "")
  if (p === "" || p === "/docs/legacy") return "/v1"
  if (p.endsWith("/docs")) return "/docs"
  const rules: [RegExp, string][] = [
    [/^\/my$/, "/v1/my/profile"],
    [/^\/my\/books(\/reviews)?$/, "/v1/my/books"],
    [/^\/my\/(thoughts|links|blogs|blogroll|socials)$/, "/v1/my/$1"],
    [/^\/my\/newsletter(\/.*)?$/, "/v1/my/newsletter$1"],
    [/^\/games$/, "/v1/games/catalog"],
    [/^\/games\/([^/]+)$/, "/v1/games/$1"],
    [/^\/quiz$/, "/v1/quiz/topics"],
    [/^\/quiz\/([^/]+)(\/submit)?$/, "/v1/quiz/topics/$1"],
    [/^\/llamaline\/v1(\/.*)?$/, "/v1/llamaline$1"],
    [/^\/tokenomics\/v1(\/.*)?$/, "/v1/tokenomics$1"],
    [/^\/doclet(\/v1)?(\/.*)?$/, "/v1/doclet$2"],
    [/^\/flights$/, "/v1/flights/positions"],
  ]
  for (const [re, to] of rules) if (re.test(p)) return p.replace(re, to)
  return null
}
