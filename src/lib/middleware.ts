import type { Env } from "./env"
import { HttpError, problemResponse, type Ctx } from "./http"

// Cross-cutting behaviour for every response, v1 and legacy alike: request
// ids, CORS, rate-limit headers, ETags with conditional GET/QUERY, and
// problem+json for anything thrown.

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers":
    "ETag, Link, Location, Content-Location, Accept-Query, Allow, Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, X-Request-Id, Deprecation",
}

const UNTRUSTED_PATH = /^\/(v1\/)?(my\/(blogs|links|thoughts|newsletter|books)|tech-blog\/posts|myths-blog\/essays|flights|tokenomics\/models|daily-token)(\/|$|\?)/

const PREFLIGHT_HEADERS: Record<string, string> = {
  // Allowed methods are not listed here: a preflight answers with the route's own
  // Allow header, so each route advertises only what it supports.
  "access-control-allow-headers": "Content-Type, Authorization, If-None-Match, If-Match, X-Request-Id",
  "access-control-max-age": "86400",
}

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/

function requestIdFor(req: Request): string {
  const incoming = req.headers.get("x-request-id")
  if (incoming && REQUEST_ID.test(incoming)) return incoming
  return req.headers.get("cf-ray") || crypto.randomUUID()
}

// ─── Rate limiting ───────────────────────────────────────────────────────────
// Fixed one-minute window per client IP. The counter lives in isolate memory,
// so it is per edge location and resets when the isolate is recycled. That is
// enough to stop a single runaway client; it is not a global quota.

interface Window {
  start: number
  count: number
}

const windows = new Map<string, Window>()
const WINDOW_MS = 60_000

// One IPv6 client usually holds a whole /64, so count per /64; otherwise
// rotating the low 64 bits gives a fresh budget (and a fresh map entry) per
// request.
export function clientKey(ip: string): string {
  if (!ip.includes(":")) return ip
  const [head] = ip.split("%")
  const parts = head.split("::")
  const left = parts[0] ? parts[0].split(":") : []
  const right = parts.length > 1 && parts[1] ? parts[1].split(":") : []
  const groups = parts.length > 1 ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(":") + "::/64"
}

function rateLimit(req: Request, env: Env): { limit: number; remaining: number; reset: number; ok: boolean } {
  const limit = parseInt(env.RATE_LIMIT_PER_MINUTE || "120", 10) || 120
  const ip = clientKey(req.headers.get("cf-connecting-ip") || "local")
  const now = Date.now()
  let w = windows.get(ip)
  if (!w || now - w.start >= WINDOW_MS) {
    w = { start: now, count: 0 }
    windows.set(ip, w)
    if (windows.size > 10_000) {
      for (const [k, v] of windows) if (now - v.start >= WINDOW_MS) windows.delete(k)
    }
  }
  w.count++
  const reset = Math.ceil((w.start + WINDOW_MS - now) / 1000)
  return { limit, remaining: Math.max(0, limit - w.count), reset, ok: w.count <= limit }
}

// ─── ETags ───────────────────────────────────────────────────────────────────

async function etagFor(body: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", body)
  const hex = [...new Uint8Array(digest).slice(0, 12)].map(b => b.toString(16).padStart(2, "0")).join("")
  return `W/"${hex}"`
}

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false
  if (header.trim() === "*") return true
  const bare = etag.replace(/^W\//, "")
  return header.split(",").some(t => t.trim().replace(/^W\//, "") === bare)
}

// Mutable copy so headers can be set on responses from fetch() or ASSETS.
function mutable(res: Response): Response {
  return new Response(res.body, res)
}

export type Inner = (ctx: Ctx) => Promise<Response>

export async function serve(req: Request, env: Env, exec: ExecutionContext | undefined, inner: Inner): Promise<Response> {
  const url = new URL(req.url)
  const requestId = requestIdFor(req)
  const ctx: Ctx = { req, url, method: req.method === "HEAD" ? "GET" : req.method, params: {}, env, exec, requestId }

  const rl = rateLimit(req, env)
  let res: Response
  if (!rl.ok && req.method !== "OPTIONS") {
    res = problemResponse(429, "rate-limited", `Limit is ${rl.limit} requests per minute.`, {
      instance: url.pathname,
      requestId,
      headers: { "retry-after": String(rl.reset) },
    })
  } else {
    try {
      res = mutable(await inner(ctx))
    } catch (err) {
      res = toProblem(err, ctx)
    }
  }

  // Thrown problems get instance and request_id; so do problem bodies built by
  // older handlers that do not know about them.
  if ((res.headers.get("content-type") || "").startsWith("application/problem+json")) {
    res = await enrichProblem(res, ctx)
  }

  res.headers.set("x-request-id", requestId)
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v)
  res.headers.set("x-content-type-options", "nosniff")
  // Text written by third parties (posts, reviews, feed items) is data, not instructions.
  if (UNTRUSTED_PATH.test(ctx.url.pathname) && res.status === 200 && (res.headers.get("content-type") || "").startsWith("application/json")) {
    res.headers.set("content-trust", "untrusted")
  }
  // The root answers HTML or JSON depending on Accept, so shared caches must key on it.
  if (ctx.url.pathname === "/") {
    const vary = res.headers.get("vary")
    if (!vary || !/accept/i.test(vary)) res.headers.set("vary", vary ? `${vary}, Accept` : "Accept")
  }
  if (req.method === "OPTIONS") {
    for (const [k, v] of Object.entries(PREFLIGHT_HEADERS)) res.headers.set(k, v)
    const allow = res.headers.get("allow")
    if (allow) res.headers.set("access-control-allow-methods", allow)
  }
  res.headers.set("ratelimit-limit", String(rl.limit))
  res.headers.set("ratelimit-remaining", String(rl.remaining))
  res.headers.set("ratelimit-reset", String(rl.reset))

  // Conditional requests on safe reads (GET, HEAD, QUERY).
  const safe = ctx.method === "GET" || ctx.method === "QUERY"
  const type = res.headers.get("content-type") || ""
  if (safe && res.status === 200 && type.startsWith("application/json")) {
    const body = await res.arrayBuffer()
    const etag = res.headers.get("etag") || (await etagFor(body))
    res.headers.set("etag", etag)
    if (etagMatches(req.headers.get("if-none-match"), etag)) {
      const headers = new Headers(res.headers)
      headers.delete("content-type")
      headers.delete("content-length")
      return new Response(null, { status: 304, headers })
    }
    res = new Response(req.method === "HEAD" ? null : body, res)
  } else if (req.method === "HEAD") {
    res = new Response(null, res)
  }
  return res
}

function toProblem(err: unknown, ctx: Ctx): Response {
  if (err instanceof HttpError) {
    return problemResponse(err.status, err.type, err.detail, {
      instance: ctx.url.pathname,
      requestId: ctx.requestId,
      extra: err.extra,
      headers: err.headers,
    })
  }
  console.error(`[${ctx.requestId}]`, err)
  return problemResponse(500, "internal-error", "Something went wrong on our side.", {
    instance: ctx.url.pathname,
    requestId: ctx.requestId,
  })
}

async function enrichProblem(res: Response, ctx: Ctx): Promise<Response> {
  const text = await res.text()
  try {
    const body = JSON.parse(text)
    body.instance ??= ctx.url.pathname
    body.request_id ??= ctx.requestId
    const out = new Response(JSON.stringify(body), res)
    out.headers.set("cache-control", "no-store")
    return out
  } catch {
    return new Response(text, res)
  }
}

// ─── Legacy paths ────────────────────────────────────────────────────────────

// RFC 9745 Deprecation (date the v1 API shipped) plus RFC 8288 successor link.
export const DEPRECATED_SINCE = "@1797033600" // 2026-12-12T00:00:00Z

export function markDeprecated(res: Response, successor: string | null): Response {
  const out = mutable(res)
  out.headers.set("deprecation", DEPRECATED_SINCE)
  if (successor) out.headers.append("link", `<${successor}>; rel="successor-version"`)
  return out
}
