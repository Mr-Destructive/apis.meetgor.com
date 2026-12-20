import { Params, json, list, notFound, paginate, type Ctx, type Router } from "../lib/http"
import { events, models, providers, type EventSeed, type ModelSeed, type ProviderSeed } from "../llamaline/seed"
import { groupIndex, type GroupInfo } from "./common"

const BASE = "/v1/llamaline"

function parseList(raw: string | undefined): string[] {
  try {
    const v = JSON.parse(raw || "[]")
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

function toProvider(p: ProviderSeed) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    website: p.website,
    country_code: p.country_code,
    founded_on: p.founded_date,
    status: p.status,
    links: { self: `${BASE}/providers/${p.id}`, models: `${BASE}/models?provider=${p.id}`, timeline: `${BASE}/providers/${p.id}/timeline` },
  }
}

function toModel(m: ModelSeed) {
  return {
    id: m.id,
    name: m.name,
    family: m.family,
    provider_id: m.provider_id,
    description: m.description,
    type: m.model_type,
    released_on: m.release_date,
    status: m.status,
    predecessor_ids: parseList(m.predecessor_ids),
    successor_ids: parseList(m.successor_ids),
    tags: parseList(m.tags),
    links: { self: `${BASE}/models/${m.id}`, provider: `${BASE}/providers/${m.provider_id}`, timeline: `${BASE}/models/${m.id}/timeline` },
  }
}

function toEvent(e: EventSeed) {
  let metadata: Record<string, unknown> | null = null
  try {
    metadata = e.metadata ? JSON.parse(e.metadata) : null
  } catch {
    metadata = null
  }
  return {
    id: e.id,
    type: e.event_type,
    occurred_on: e.event_date,
    title: e.title,
    description: e.description,
    provider_id: e.provider_id || null,
    model_id: e.model_id || null,
    source_url: e.source_url || null,
    source_type: e.source_type || null,
    metadata,
    tags: parseList(e.tags),
    links: { self: `${BASE}/timeline/${e.id}` },
  }
}

function lower(list: string[] | undefined): string[] | undefined {
  return list?.map(s => s.toLowerCase())
}

function contains(hay: string[], needle: string): boolean {
  return hay.some(h => h.toLowerCase().includes(needle.toLowerCase()))
}

function sortBy<T extends Record<string, unknown>>(items: T[], field: string, desc: boolean): T[] {
  const dir = desc ? -1 : 1
  return [...items].sort((a, b) => dir * String(a[field] ?? "").localeCompare(String(b[field] ?? "")))
}

function listProviders(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const q = p.string("q")
  const page = p.page()
  p.done()
  let items = providers.map(toProvider)
  if (q) items = items.filter(x => contains([x.name, x.description], q))
  return list(ctx, paginate(items, page), { cache: "static" })
}

function getProvider(ctx: Ctx): Response {
  const p = providers.find(x => x.id === ctx.params.id)
  if (!p) throw notFound(`No provider ${ctx.params.id}.`)
  return json(toProvider(p), { cache: "static" })
}

function listModels(ctx: Ctx): Response {
  const p = Params.from(ctx)
  // Ids are lowercase; accept any case so provider=OpenAI still matches.
  const provider = lower(p.list("provider"))
  const family = p.string("family")
  const status = p.string("status")?.toLowerCase()
  const type = lower(p.list("type"))
  const tag = lower(p.list("tag"))
  const q = p.string("q")
  const sort = p.sort("sort", ["released_on", "name"] as const, "-released_on")
  const page = p.page()
  p.done()

  let items = models.map(toModel)
  if (provider) items = items.filter(m => provider.includes(m.provider_id))
  if (family) items = items.filter(m => m.family.toLowerCase() === family.toLowerCase())
  if (status) items = items.filter(m => m.status === status)
  if (type) items = items.filter(m => type.includes(m.type))
  if (tag) items = items.filter(m => m.tags.some(t => tag.includes(t.toLowerCase())))
  if (q) items = items.filter(m => contains([m.id, m.name, m.description], q))
  items = sortBy(items, sort.field, sort.desc)

  return list(ctx, paginate(items, page), {
    cache: "static",
    equivalent: {
      provider: provider?.join(","),
      family,
      status,
      type: type?.join(","),
      tag: tag?.join(","),
      q,
      sort: sort.raw !== "-released_on" ? sort.raw : undefined,
      limit: page.limit !== 20 ? page.limit : undefined,
      cursor: p.string("cursor"),
    },
  })
}

function getModel(ctx: Ctx): Response {
  const m = models.find(x => x.id === ctx.params.id)
  if (!m) throw notFound(`No model ${ctx.params.id}.`)
  return json(toModel(m), { cache: "static" })
}

// The timeline, optionally scoped to one provider or model by the path.
function timeline(scope?: "provider" | "model") {
  return (ctx: Ctx): Response => {
    if (scope === "provider" && !providers.some(x => x.id === ctx.params.id)) throw notFound(`No provider ${ctx.params.id}.`)
    if (scope === "model" && !models.some(x => x.id === ctx.params.id)) throw notFound(`No model ${ctx.params.id}.`)

    const p = Params.from(ctx)
    const type = lower(p.list("type"))
    const provider = scope ? undefined : lower(p.list("provider"))
    const model = scope ? undefined : lower(p.list("model"))
    const from = p.date("from")
    const to = p.date("to")
    const q = p.string("q")
    const sort = p.sort("sort", ["occurred_on"] as const, "-occurred_on")
    const page = p.page()
    p.done()

    let items = events.map(toEvent)
    if (scope === "provider") items = items.filter(e => e.provider_id === ctx.params.id)
    if (scope === "model") items = items.filter(e => e.model_id === ctx.params.id)
    if (type) items = items.filter(e => type.includes(e.type))
    if (provider) items = items.filter(e => e.provider_id !== null && provider.includes(e.provider_id))
    if (model) items = items.filter(e => e.model_id !== null && model.includes(e.model_id))
    if (from !== undefined) items = items.filter(e => Date.parse(e.occurred_on) >= from)
    if (to !== undefined) items = items.filter(e => Date.parse(e.occurred_on) <= to)
    if (q) items = items.filter(e => contains([e.title, e.description], q))
    items = sortBy(items, "occurred_on", sort.desc)

    return list(ctx, paginate(items, page), {
      cache: "static",
      equivalent: {
        type: type?.join(","),
        provider: provider?.join(","),
        model: model?.join(","),
        from: p.string("from"),
        to: p.string("to"),
        q,
        sort: sort.raw !== "-occurred_on" ? sort.raw : undefined,
        limit: page.limit !== 20 ? page.limit : undefined,
        cursor: p.string("cursor"),
      },
    })
  }
}

function getEvent(ctx: Ctx): Response {
  const e = events.find(x => x.id === ctx.params.id)
  if (!e) throw notFound(`No timeline event ${ctx.params.id}.`)
  return json(toEvent(e), { cache: "static" })
}

export const llamalineGroup: GroupInfo = {
  id: "llamaline",
  category: "data",
  name: "Llamaline",
  description: "A timeline of AI model providers, models and releases.",
  resources: [
    { href: `${BASE}/providers`, methods: ["GET"], description: "Providers" },
    { href: `${BASE}/providers/{id}`, methods: ["GET"], description: "One provider" },
    { href: `${BASE}/providers/{id}/timeline`, methods: ["GET", "QUERY"], description: "Events for one provider" },
    { href: `${BASE}/models`, methods: ["GET", "QUERY"], description: "Models, filterable" },
    { href: `${BASE}/models/{id}`, methods: ["GET"], description: "One model" },
    { href: `${BASE}/models/{id}/timeline`, methods: ["GET", "QUERY"], description: "Events for one model" },
    { href: `${BASE}/timeline`, methods: ["GET", "QUERY"], description: "All events, filterable" },
    { href: `${BASE}/timeline/{id}`, methods: ["GET"], description: "One event" },
  ],
}

export function mountLlamaline(r: Router): void {
  r.get(BASE, ctx => groupIndex(ctx, llamalineGroup))
  r.get(`${BASE}/providers`, listProviders)
  r.get(`${BASE}/providers/:id`, getProvider)
  r.read(`${BASE}/providers/:id/timeline`, timeline("provider"))
  r.read(`${BASE}/models`, listModels)
  r.get(`${BASE}/models/:id`, getModel)
  r.read(`${BASE}/models/:id/timeline`, timeline("model"))
  r.read(`${BASE}/timeline`, timeline())
  r.get(`${BASE}/timeline/:id`, getEvent)
}
