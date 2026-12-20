import type { Env } from "./env"
import { PROBLEM_TYPES, problemUri, recoveryFor } from "./problems"

// ─── Errors ──────────────────────────────────────────────────────────────────

export interface FieldError {
  name: string
  reason: string
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public type: string,
    public detail: string,
    public extra: Record<string, unknown> = {},
    public headers: Record<string, string> = {},
  ) {
    super(detail)
  }
}

export function invalid(errors: FieldError[]): HttpError {
  const detail = errors.map(e => `${e.name}: ${e.reason}`).join("; ")
  return new HttpError(422, "invalid-parameters", detail, { errors })
}

export function notFound(detail: string): HttpError {
  return new HttpError(404, "not-found", detail)
}

export function problemResponse(
  status: number,
  type: string,
  detail: string,
  opts: { instance?: string; requestId?: string; extra?: Record<string, unknown>; headers?: Record<string, string> } = {},
): Response {
  const known = Object.hasOwn(PROBLEM_TYPES, type) ? PROBLEM_TYPES[type] : undefined
  const body = {
    type: problemUri(type),
    title: known?.title ?? type,
    status,
    detail,
    ...recoveryFor(type),
    instance: opts.instance,
    request_id: opts.requestId,
    ...opts.extra,
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...opts.headers },
  })
}

// ─── Context and responses ───────────────────────────────────────────────────

export interface Ctx {
  req: Request
  url: URL
  method: string // HEAD is reported as GET
  params: Record<string, string>
  env: Env
  exec?: ExecutionContext
  requestId: string
  // Parsed JSON body for QUERY routes.
  query?: Record<string, unknown>
}

export type CachePolicy = "static" | "feed" | "live" | "none"

const CACHE_CONTROL: Record<CachePolicy, string> = {
  static: "public, max-age=3600",
  feed: "public, max-age=300, stale-while-revalidate=3600",
  live: "public, max-age=60",
  none: "no-store",
}

export function json(
  data: unknown,
  opts: { status?: number; cache?: CachePolicy; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(data), {
    status: opts.status ?? 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": CACHE_CONTROL[opts.cache ?? "none"],
      ...opts.headers,
    },
  })
}

// ─── Parameters (shared by GET query strings and QUERY bodies) ───────────────

// Params reads a flat set of named inputs from either a URL query string or a
// JSON object, so GET and QUERY handlers share one validation path. Values
// that come from a URL are strings; JSON values keep their types.
export class Params {
  readonly errors: FieldError[] = []
  private readonly used = new Set<string>()

  private constructor(private readonly values: Record<string, unknown>, readonly fromBody: boolean) {}

  static from(ctx: Ctx): Params {
    if (ctx.query) return new Params(ctx.query, true)
    return Params.fromSearch(ctx.url)
  }

  static fromValues(values: Record<string, unknown>, fromBody: boolean): Params {
    return new Params(values, fromBody)
  }

  static fromSearch(url: URL): Params {
    const values: Record<string, unknown> = {}
    for (const [k, v] of url.searchParams) values[k] = v
    return new Params(values, false)
  }

  raw(name: string): unknown {
    this.used.add(name)
    const v = this.values[name]
    return v === "" ? undefined : v
  }

  fail(name: string, reason: string): undefined {
    this.errors.push({ name, reason })
    return undefined
  }

  string(name: string, opts: { max?: number } = {}): string | undefined {
    const v = this.raw(name)
    if (v === undefined || v === null) return undefined
    if (typeof v !== "string") return this.fail(name, "must be a string")
    if (opts.max && v.length > opts.max) return this.fail(name, `must be at most ${opts.max} characters`)
    return v.trim() || undefined
  }

  number(name: string, opts: { min?: number; max?: number; integer?: boolean } = {}): number | undefined {
    const v = this.raw(name)
    if (v === undefined || v === null) return undefined
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
    if (!Number.isFinite(n)) return this.fail(name, "must be a number")
    if (opts.integer && !Number.isInteger(n)) return this.fail(name, "must be an integer")
    if (opts.min !== undefined && n < opts.min) return this.fail(name, `must be >= ${opts.min}`)
    if (opts.max !== undefined && n > opts.max) return this.fail(name, `must be <= ${opts.max}`)
    return n
  }

  integer(name: string, opts: { min?: number; max?: number } = {}): number | undefined {
    return this.number(name, { ...opts, integer: true })
  }

  boolean(name: string): boolean | undefined {
    const v = this.raw(name)
    if (v === undefined || v === null) return undefined
    if (typeof v === "boolean") return v
    if (v === "true" || v === "1") return true
    if (v === "false" || v === "0") return false
    return this.fail(name, "must be true or false")
  }

  // Enum values match case-insensitively and come back in their canonical
  // spelling: modality=Image is as clear as modality=image.
  oneOf<T extends string>(name: string, allowed: readonly T[]): T | undefined {
    const v = this.string(name)
    if (v === undefined) return undefined
    const hit = allowed.find(a => a.toLowerCase() === v.toLowerCase())
    if (!hit) return this.fail(name, `must be one of: ${allowed.join(", ")}`)
    return hit
  }

  // Comma-separated in a URL, array (or comma string) in a JSON body.
  list(name: string, opts: { allowed?: readonly string[]; max?: number } = {}): string[] | undefined {
    const v = this.raw(name)
    if (v === undefined || v === null) return undefined
    let items: string[]
    if (Array.isArray(v)) {
      if (!v.every(x => typeof x === "string")) return this.fail(name, "must be an array of strings")
      items = v as string[]
    } else if (typeof v === "string") {
      items = v.split(",")
    } else {
      return this.fail(name, "must be a list of strings")
    }
    items = items.map(s => s.trim()).filter(Boolean)
    if (opts.max && items.length > opts.max) return this.fail(name, `must have at most ${opts.max} items`)
    if (opts.allowed) {
      const canon = (i: string) => opts.allowed!.find(a => a.toLowerCase() === i.toLowerCase())
      const bad = items.filter(i => !canon(i))
      if (bad.length) return this.fail(name, `unknown values ${bad.join(", ")}; allowed: ${opts.allowed.join(", ")}`)
      items = items.map(i => canon(i)!)
    }
    return items.length ? items : undefined
  }

  // ISO 8601 date or date-time. Returned as epoch milliseconds.
  date(name: string): number | undefined {
    const v = this.string(name)
    if (v === undefined) return undefined
    if (!/^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(v)) return this.fail(name, "must be an ISO 8601 date, like 2026-01-31")
    const t = Date.parse(v)
    return Number.isNaN(t) ? this.fail(name, "is not a valid date") : t
  }

  // Sort spec: "field" ascending or "-field" descending.
  sort<T extends string>(name: string, fields: readonly T[], fallback: string): { field: T; desc: boolean; raw: string } {
    const v = (this.string(name) ?? fallback).toLowerCase()
    const desc = v.startsWith("-")
    const field = (desc ? v.slice(1) : v) as T
    if (!fields.includes(field)) {
      this.fail(name, `must be one of: ${fields.flatMap(f => [f, `-${f}`]).join(", ")}`)
      const fb = fallback.replace(/^-/, "") as T
      return { field: fb, desc: fallback.startsWith("-"), raw: fallback }
    }
    return { field, desc, raw: v }
  }

  page(opts: { defaultLimit?: number; maxLimit?: number } = {}): PageParams {
    const limit = this.integer("limit", { min: 1, max: opts.maxLimit ?? 100 }) ?? opts.defaultLimit ?? 20
    const cursor = this.string("cursor")
    let offset = 0
    if (cursor) {
      const decoded = decodeCursor(cursor)
      if (decoded === null) this.fail("cursor", "is not a cursor returned by this API")
      else offset = decoded
    }
    return { limit, offset }
  }

  // Reject parameters this endpoint does not know about, in query strings
  // and bodies alike. Ignoring them is worse than failing: ?offset=20 or
  // ?providers=openai would answer 200 with the wrong page or an unfiltered
  // list, and nothing would tell the caller. Cache busters (_, _=123) and
  // utm_* tags are let through. Call after every value has been read.
  done(): void {
    const known = [...this.used]
    for (const key of Object.keys(this.values)) {
      if (this.used.has(key)) continue
      if (!this.fromBody && (key.startsWith("_") || key.startsWith("utm_"))) continue
      this.errors.push({ name: key, reason: unknownReason(key, known, this.fromBody) })
    }
    if (this.errors.length) throw invalid(this.errors)
  }
}

// Common names from other APIs, mapped to what this API calls them.
const PARAM_HINTS: Record<string, string> = {
  offset: "pagination uses cursors: pass page.next_cursor from the previous response as cursor",
  page: "pagination uses cursors: pass page.next_cursor from the previous response as cursor",
  skip: "pagination uses cursors: pass page.next_cursor from the previous response as cursor",
  start: "pagination uses cursors: pass page.next_cursor from the previous response as cursor",
  per_page: "use limit",
  page_size: "use limit",
  pagesize: "use limit",
  size: "use limit",
  count: "use limit",
  top: "use limit",
  max: "use limit",
  search: "use q",
  query: "use q",
  keyword: "use q",
  order: "use sort, with a leading - for descending (sort=-field)",
  order_by: "use sort, with a leading - for descending (sort=-field)",
  orderby: "use sort, with a leading - for descending (sort=-field)",
  sort_by: "use sort, with a leading - for descending (sort=-field)",
  dir: "use sort, with a leading - for descending (sort=-field)",
  direction: "use sort, with a leading - for descending (sort=-field)",
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}

function unknownReason(key: string, known: string[], fromBody: boolean): string {
  const what = fromBody ? "query member" : "parameter"
  const lower = key.slice(0, 64).toLowerCase()
  const exact = known.find(k => k === lower)
  const plural = known.find(k => k === lower.replace(/s$/, "") || `${k}s` === lower)
  const close = known
    .filter(k => k.length > 2)
    .map(k => ({ k, d: editDistance(lower, k) }))
    .filter(x => x.d <= Math.max(1, Math.floor(x.k.length / 4)))
    .sort((a, b) => a.d - b.d)[0]?.k
  const mapped = Object.hasOwn(PARAM_HINTS, lower) ? PARAM_HINTS[lower] : undefined
  if (exact ?? plural) return `is not a known ${what}; did you mean ${exact ?? plural}?`
  if (mapped) return `is not a known ${what}; ${mapped}`
  if (close) return `is not a known ${what}; did you mean ${close}?`
  return `is not a known ${what}. Known: ${known.sort().join(", ")}`
}

// ─── Pagination ──────────────────────────────────────────────────────────────

export interface PageParams {
  limit: number
  offset: number
}

export interface Page<T> {
  data: T[]
  page: { limit: number; total: number; next_cursor: string | null }
}

function b64url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function encodeCursor(offset: number): string {
  return b64url(`o:${offset}`)
}

export function decodeCursor(cursor: string): number | null {
  try {
    const raw = atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))
    // At most 9 digits: a forged cursor cannot overflow into Infinity or a
    // value D1 refuses to bind as OFFSET.
    const m = raw.match(/^o:(\d{1,9})$/)
    return m ? parseInt(m[1], 10) : null
  } catch {
    return null
  }
}

export function paginate<T>(items: T[], p: PageParams): Page<T> {
  const end = p.offset + p.limit
  return {
    data: items.slice(p.offset, end),
    page: { limit: p.limit, total: items.length, next_cursor: end < items.length ? encodeCursor(end) : null },
  }
}

// Response for a collection. For GET it adds a Link rel="next" header. For
// QUERY it adds Content-Location pointing at the equivalent GET URL when the
// normalized query can be expressed as a query string.
export function list<T>(
  ctx: Ctx,
  page: Page<T>,
  opts: { cache: CachePolicy; equivalent?: Record<string, string | number | boolean | undefined>; extra?: Record<string, unknown> },
): Response {
  const headers: Record<string, string> = {}
  const getUrl = equivalentGet(ctx, opts.equivalent)
  if (ctx.method === "QUERY" && getUrl) headers["content-location"] = getUrl
  if (page.page.next_cursor) {
    const base = getUrl ?? (ctx.method === "GET" ? ctx.url.pathname + ctx.url.search : undefined)
    if (base) {
      const next = new URL(base, ctx.url.origin)
      next.searchParams.set("cursor", page.page.next_cursor)
      headers["link"] = `<${next.pathname}${next.search}>; rel="next"`
    }
  }
  return json({ ...page, ...opts.extra }, { cache: opts.cache, headers })
}

export function equivalentGet(ctx: Ctx, flat?: Record<string, string | number | boolean | undefined>): string | undefined {
  if (!flat) return undefined
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(flat)) {
    if (v !== undefined && v !== "") qs.set(k, String(v))
  }
  const s = qs.toString()
  return ctx.url.pathname + (s ? `?${s}` : "")
}

// ─── Router ──────────────────────────────────────────────────────────────────

export type Handler = (ctx: Ctx) => Promise<Response> | Response

interface Route {
  method: string
  pattern: RegExp
  keys: string[]
  handler: Handler
}

export const ACCEPT_QUERY = "application/json"

export class Router {
  private routes: Route[] = []

  add(method: string, path: string, handler: Handler): this {
    const keys: string[] = []
    const source = path.replace(/:(\w+)/g, (_, key) => {
      keys.push(key)
      return "([^/]+)"
    })
    this.routes.push({ method, pattern: new RegExp(`^${source}/?$`), keys, handler })
    return this
  }

  get(path: string, h: Handler) { return this.add("GET", path, h) }
  post(path: string, h: Handler) { return this.add("POST", path, h) }
  delete(path: string, h: Handler) { return this.add("DELETE", path, h) }
  query(path: string, h: Handler) { return this.add("QUERY", path, h) }
  // GET with query-string params plus QUERY with a JSON body, same handler.
  read(path: string, h: Handler) { return this.get(path, h).query(path, h) }

  match(method: string, pathname: string): { route?: Route; params: Record<string, string>; allowed: string[] } | null {
    let allowed: string[] = []
    for (const r of this.routes) {
      const m = r.pattern.exec(pathname)
      if (!m) continue
      const params: Record<string, string> = {}
      try {
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])))
      } catch {
        continue // malformed percent-encoding: not a match, so a 404 rather than a 500
      }
      if (r.method === method) return { route: r, params, allowed: [] }
      allowed.push(r.method)
    }
    if (!allowed.length) return null
    if (allowed.includes("GET")) allowed.push("HEAD")
    allowed = [...new Set([...allowed, "OPTIONS"])]
    return { params: {}, allowed }
  }

  methodsFor(pathname: string): string[] {
    return this.match("\u0000", pathname)?.allowed ?? []
  }

  async handle(ctx: Ctx): Promise<Response | null> {
    const { req, url } = ctx
    const methods = this.methodsFor(url.pathname)
    if (!methods.length) return null
    const acceptsQuery = methods.includes("QUERY")
    const queryHeaders: Record<string, string> = acceptsQuery ? { "accept-query": ACCEPT_QUERY } : {}

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { allow: methods.join(", "), ...queryHeaders } })
    }

    const found = this.match(ctx.method, url.pathname)!
    if (!found.route) {
      throw new HttpError(405, "method-not-allowed", `${req.method} is not supported here. Use ${methods.join(", ")}.`, {}, { allow: methods.join(", "), ...queryHeaders })
    }
    ctx.params = found.params

    if (ctx.method === "QUERY") ctx.query = await readQueryBody(req)

    const res = await found.route.handler(ctx)
    for (const [k, v] of Object.entries(queryHeaders)) res.headers.set(k, v)
    return res
  }
}

// JSON bodies (QUERY filters, game moves, refresh) are small; cap them while
// reading so a chunked body cannot stream megabytes into the isolate.
export const MAX_JSON_BYTES = 64 * 1024

export async function readBytes(req: Request, max = MAX_JSON_BYTES): Promise<Uint8Array> {
  const tooLarge = () => new HttpError(413, "payload-too-large", `Request bodies here are limited to ${max / 1024} KB.`)
  const declared = req.headers.get("content-length")
  if (declared !== null && Number(declared) > max) throw tooLarge()
  if (!req.body) return new Uint8Array()
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

async function readText(req: Request): Promise<string> {
  return new TextDecoder().decode(await readBytes(req))
}

// RFC 10008: a QUERY without Content-Type, or with a body that does not match
// it, is a 400. An unsupported format is a 415 that lists Accept-Query.
async function readQueryBody(req: Request): Promise<Record<string, unknown>> {
  const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  if (!type) {
    throw new HttpError(400, "bad-request", "QUERY needs a Content-Type. Send the query as application/json.")
  }
  if (type !== "application/json") {
    throw new HttpError(415, "unsupported-media-type", `Query format ${type} is not supported. Use application/json.`, {}, { "accept-query": ACCEPT_QUERY })
  }
  const text = await readText(req)
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new HttpError(400, "bad-request", "The body is not valid JSON.")
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(422, "invalid-parameters", "The query must be a JSON object.", { errors: [{ name: "body", reason: "must be a JSON object" }] })
  }
  return body as Record<string, unknown>
}

// Read a JSON body for POST endpoints.
export async function readJson<T = Record<string, unknown>>(req: Request, opts: { optional?: boolean } = {}): Promise<T> {
  const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  const text = await readText(req)
  if (!text.trim()) {
    if (opts.optional) return {} as T
    throw new HttpError(400, "bad-request", "A JSON body is required.")
  }
  if (type && type !== "application/json") {
    throw new HttpError(415, "unsupported-media-type", `Content-Type ${type} is not supported. Use application/json.`)
  }
  try {
    const body = JSON.parse(text)
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error()
    return body as T
  } catch {
    throw new HttpError(400, "bad-request", "The body must be a JSON object.")
  }
}
