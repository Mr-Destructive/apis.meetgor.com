// Essays from mythstomeaning.meetgor.com, read from the site\x27s feed. The writing
// is the owner\x27s own, so it is not marked untrusted.
import { upstreams } from "../lib/env"
import { HttpError, Params, json, list, notFound, paginate, type Ctx, type Router } from "../lib/http"
import { groupIndex, type GroupInfo } from "./common"

const TTL_MS = 10 * 60_000
let cached: { at: number; items: Essay[] } | null = null

export interface Essay {
  title: string
  url: string
  path: string
  section: string
  published_at: string | null
  excerpt: string
}

export const mythsBlogGroup: GroupInfo = {
  id: "myths-blog",
  category: "blog",
  name: "Myths to Meaning",
  description: "Essays on Indian mythology and scripture, read for meaning in the modern world. From the Myths to Meaning blog.",
  resources: [
    { href: "/v1/myths-blog/essays", methods: ["GET"], description: "Essays, filterable by section" },
    { href: "/v1/myths-blog/essay", methods: ["GET"], description: "One essay, by its path" },
  ],
}

// Unescape first, then strip tags: the feed escapes its HTML, so the tags only
// appear once the entities are decoded.
function decode(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function tag(raw: string, name: string): string {
  const m = raw.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))
  return m ? m[1].trim() : ""
}

export function parseEssays(xml: string): Essay[] {
  const out: Essay[] = []
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const raw = m[1]
    const title = decode(tag(raw, "title"))
    const url = decode(tag(raw, "link"))
    if (!title || !url) continue
    let path = "/"
    try {
      path = new URL(url).pathname
    } catch {
      // keep the default
    }
    const parts = path.split("/").filter(Boolean)
    const pub = Date.parse(tag(raw, "pubDate"))
    out.push({
      title,
      url,
      path,
      section: parts.length > 1 ? parts[0] : "",
      published_at: Number.isNaN(pub) ? null : new Date(pub).toISOString(),
      excerpt: decode(tag(raw, "description")).slice(0, 300),
    })
  }
  return out
}

async function essays(ctx: Ctx): Promise<Essay[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.items
  const url = upstreams(ctx.env).essaysFeed
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  } catch {
    throw new HttpError(502, "upstream-unavailable", "The essays feed could not be reached. Retry later.")
  }
  if (!res.ok) throw new HttpError(502, "upstream-unavailable", `The essays feed answered HTTP ${res.status}. Retry later.`)
  const items = parseEssays(await res.text())
  cached = { at: Date.now(), items }
  return items
}

async function items(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const section = p.string("section")
  const page = p.page({ defaultLimit: 20, maxLimit: 100 })
  p.done()
  const all = await essays(ctx)
  const filtered = section ? all.filter(e => e.section === section) : all
  return list(ctx, paginate(filtered, page), { cache: "feed" })
}

async function item(ctx: Ctx): Promise<Response> {
  const path = ctx.url.searchParams.get("path")
  if (!path) throw new HttpError(422, "invalid-parameters", "path is required, for example /navratri/2026/day-9/.", { errors: [{ name: "path", reason: "required" }] })
  const normalized = path.startsWith("/") ? path : `/${path}`
  const found = (await essays(ctx)).find(e => e.path === normalized)
  if (!found) throw notFound(`No essay at ${normalized}. List them at /v1/essays/items.`)
  return json(found, { cache: "feed" })
}

export function mountMythsBlog(r: Router): void {
  r.get("/v1/myths-blog", ctx => groupIndex(ctx, mythsBlogGroup))
  r.get("/v1/myths-blog/essays", items)
  r.get("/v1/myths-blog/essay", item)
}
