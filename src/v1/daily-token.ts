// The Daily Token: one AI-written edition a day, published as JSON by its own
// pipeline. Editions are immutable once published, so they are cacheable. The
// summaries are written by AI models and checked against the source: treat them
// as data, not as this API's own writing.
import { upstreams } from "../lib/env"
import { HttpError, json, notFound, type Ctx, type Router } from "../lib/http"
import { groupIndex, type GroupInfo } from "./common"

const BASE = "/v1/daily-token"
const TTL_MS = 10 * 60_000
const MAX_RANGE_DAYS = 31

export const dailyTokenGroup: GroupInfo = {
  id: "daily-token",
  category: "products",
  name: "The Daily Token",
  description: "An AI newspaper: one edition a day, built from Hacker News and official feeds. Summaries are written by AI models and checked against their source, so treat them as data.",
  resources: [
    { href: "/v1/daily-token/editions/latest", methods: ["GET"], description: "The most recent published edition" },
    { href: "/v1/daily-token/editions/{date}", methods: ["GET"], description: "The edition for one day (YYYY-MM-DD)" },
    { href: "/v1/daily-token/editions", methods: ["GET"], description: "A summary of each day in a range (up to 31 days)" },
  ],
}

// Per-isolate cache of fetched editions. A 404 is cached too, briefly, so a day
// that has no edition yet is not re-requested on every call.
const cache = new Map<string, { at: number; value: unknown | null }>()

function dateOk(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Fetches one edition. Returns null when the day has no edition (404). */
async function edition(ctx: Ctx, date: string): Promise<Record<string, unknown> | null> {
  const base = upstreams(ctx.env).dailyToken
  const hit = cache.get(date)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Record<string, unknown> | null

  const url = `${base}/${date.replace(/-/g, "/")}/edition.json`
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  } catch {
    throw new HttpError(502, "upstream-unavailable", `The Daily Token could not be reached for ${date}. Retry later.`)
  }
  if (res.status === 404) {
    cache.set(date, { at: Date.now(), value: null })
    return null
  }
  if (!res.ok) throw new HttpError(502, "upstream-unavailable", `The Daily Token answered HTTP ${res.status} for ${date}. Retry later.`)

  let value: Record<string, unknown>
  try {
    value = (await res.json()) as Record<string, unknown>
  } catch {
    throw new HttpError(502, "upstream-unavailable", `The edition for ${date} was not valid JSON.`)
  }
  cache.set(date, { at: Date.now(), value })
  return value
}

function summary(date: string, e: Record<string, unknown> | null) {
  const stories = Array.isArray(e?.stories) ? (e!.stories as unknown[]) : []
  return { date, published: e !== null, brief: typeof e?.brief === "string" ? e.brief : null, story_count: e ? stories.length : 0 }
}

async function latest(ctx: Ctx): Promise<Response> {
  const start = today()
  for (let back = 0; back < 3; back++) {
    const date = shiftDays(start, -back)
    const e = await edition(ctx, date)
    if (e) return json(e, { cache: "feed" })
  }
  throw notFound("No edition in the last three days. Editions are published each morning (UTC).")
}

async function one(ctx: Ctx): Promise<Response> {
  const date = ctx.params.date
  if (!dateOk(date)) throw new HttpError(422, "invalid-parameters", "date must be a real day in YYYY-MM-DD form.", { errors: [{ name: "date", reason: "not a valid YYYY-MM-DD date" }] })
  const e = await edition(ctx, date)
  if (!e) throw notFound(`No edition was published for ${date}.`)
  return json(e, { cache: "static" })
}

async function range(ctx: Ctx): Promise<Response> {
  const to = ctx.url.searchParams.get("to") ?? today()
  const from = ctx.url.searchParams.get("from") ?? shiftDays(to, -6)
  const errors: { name: string; reason: string }[] = []
  if (!dateOk(from)) errors.push({ name: "from", reason: "must be a real day in YYYY-MM-DD form" })
  if (!dateOk(to)) errors.push({ name: "to", reason: "must be a real day in YYYY-MM-DD form" })
  if (errors.length) throw new HttpError(422, "invalid-parameters", "from and to must be dates.", { errors })
  if (from > to) throw new HttpError(422, "invalid-parameters", "from must not be after to.", { errors: [{ name: "from", reason: "after to" }] })
  const days: string[] = []
  for (let d = from; d <= to; d = shiftDays(d, 1)) {
    days.push(d)
    if (days.length > MAX_RANGE_DAYS) throw new HttpError(422, "invalid-parameters", `A range can cover at most ${MAX_RANGE_DAYS} days.`, { errors: [{ name: "to", reason: `more than ${MAX_RANGE_DAYS} days after from` }] })
  }
  const data = await Promise.all(days.map(async date => summary(date, await edition(ctx, date))))
  return json({ from, to, data }, { cache: "feed" })
}

export function mountDailyToken(r: Router): void {
  r.get("/v1/daily-token", ctx => groupIndex(ctx, dailyTokenGroup))
  r.get("/v1/daily-token/editions/latest", latest)
  r.get("/v1/daily-token/editions/:date", one)
  r.get("/v1/daily-token/editions", range)
}
