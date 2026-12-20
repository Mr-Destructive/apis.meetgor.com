import { HttpError, Params, json, list, notFound, paginate, type Ctx, type Router } from "../lib/http"
import { computeEstimate, getAllModels } from "../tokenomics"
import { canonicalModelId, canonicalProvider, catalogProviders, isCuratedProvider } from "../tokenomics/catalog"
import { type PricingTier, type TokenomicsModel, type TokenomicsProvider } from "../tokenomics/seed"
import { groupIndex, type GroupInfo } from "./common"

const BASE = "/v1/tokenomics"
const MODALITIES = ["text", "image", "audio", "video", "file", "pdf"] as const

// Router pseudo-models on OpenRouter report -1 as "price depends on the
// routed model". Expose that as null and keep those models out of cost math.
function price(n: number | undefined): number | null {
  return n === undefined || n < 0 ? null : n
}

function hasFixedPrice(m: TokenomicsModel): boolean {
  const t = m.pricing[0]
  return !!t && t.inputPricePer1M >= 0 && t.outputPricePer1M >= 0
}

function toPricing(t: PricingTier) {
  return {
    input_per_1m: price(t.inputPricePer1M),
    output_per_1m: price(t.outputPricePer1M),
    cache_read_per_1m: price(t.cacheReadPricePer1M),
    cache_write_per_1m: price(t.cacheWritePricePer1M),
    reasoning_per_1m: price(t.reasoningPricePer1M),
    batch_input_per_1m: price(t.batchInputPricePer1M),
    batch_output_per_1m: price(t.batchOutputPricePer1M),
    audio_per_1m: price(t.audioPricePer1M),
    image: t.imagePrice
      ? { per_tile: t.imagePrice.perTile ?? null, per_image: t.imagePrice.perImage ?? null, per_1m_pixel_tokens: t.imagePrice.per1MPixelTokens ?? null }
      : null,
    currency: t.currency,
    effective_on: t.effectiveDate || null,
    source: t.source || null,
    notes: t.notes ?? null,
  }
}

function toProvider(p: TokenomicsProvider, all: TokenomicsModel[]) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    website: p.website || null,
    pricing_url: p.pricingUrl || null,
    country_code: p.countryCode || null,
    status: p.status,
    // false: known only from the OpenRouter catalogue, without curated details.
    curated: isCuratedProvider(p.id),
    model_count: all.filter(m => m.providerId === p.id).length,
    links: { self: `${BASE}/providers/${p.id}`, models: `${BASE}/models?provider=${p.id}` },
  }
}

function modelLinks(m: TokenomicsModel) {
  return { self: `${BASE}/models/${m.id}`, pricing: `${BASE}/models/${m.id}/pricing`, provider: `${BASE}/providers/${m.providerId}` }
}

function toModelSummary(m: TokenomicsModel) {
  return {
    id: m.id,
    name: m.name,
    provider_id: m.providerId,
    family: m.family,
    status: m.status,
    // 0 in the sources means "not published".
    context_window: m.contextWindow || null,
    max_output_tokens: m.maxOutputTokens || null,
    modalities: m.modalities,
    tags: m.tags,
    pricing: toPricing(m.pricing[0]),
    links: modelLinks(m),
  }
}

function toModel(m: TokenomicsModel) {
  return {
    ...toModelSummary(m),
    description: m.description,
    knowledge_cutoff: m.knowledgeCutoff ?? null,
    released_on: m.releaseDate ?? null,
    deprecated_on: m.deprecationDate ?? null,
    open_weights_url: m.openWeightsUrl ?? null,
    pricing_history: m.pricing.map(toPricing),
  }
}

async function findModel(ctx: Ctx, id: string): Promise<TokenomicsModel> {
  const m = (await getAllModels(ctx.env)).find(x => x.id === canonicalModelId(id))
  if (!m) throw notFound(`No model ${id}. List models at ${BASE}/models?q=${encodeURIComponent(id.replace(/^or-/, "").split(/[-/]/).slice(0, 2).join(" "))}.`)
  return m
}

async function listProviders(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const q = p.string("q")
  const page = p.page()
  p.done()
  const all = await getAllModels(ctx.env)
  let items = catalogProviders().map(x => toProvider(x, all))
  if (q) items = items.filter(x => `${x.id} ${x.name} ${x.description}`.toLowerCase().includes(q.toLowerCase()))
  return list(ctx, paginate(items, page), { cache: "static" })
}

async function getProvider(ctx: Ctx): Promise<Response> {
  const p = catalogProviders().find(x => x.id === canonicalProvider(ctx.params.id))
  if (!p) throw notFound(`No provider ${ctx.params.id}. See ${BASE}/providers.`)
  return json(toProvider(p, await getAllModels(ctx.env)), { cache: "static" })
}

const MODEL_SORTS = ["name", "provider", "input_price", "output_price", "context_window"] as const

async function listModels(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const provider = p.list("provider")?.map(canonicalProvider)
  const family = p.string("family")
  const status = p.string("status")?.toLowerCase()
  const modality = p.oneOf("modality", MODALITIES)
  const maxInput = p.number("max_input_price", { min: 0 })
  const maxOutput = p.number("max_output_price", { min: 0 })
  const tag = p.list("tag")?.map(t => t.toLowerCase())
  const q = p.string("q")
  const sort = p.sort("sort", MODEL_SORTS, "provider")
  const page = p.page()
  p.done()

  let items = (await getAllModels(ctx.env)).map(toModelSummary)
  if (provider) items = items.filter(m => provider.includes(m.provider_id))
  if (family) items = items.filter(m => m.family.toLowerCase() === family.toLowerCase())
  if (status) items = items.filter(m => m.status === status)
  if (modality) items = items.filter(m => (m.modalities.input as string[]).includes(modality) || (m.modalities.output as string[]).includes(modality))
  if (maxInput !== undefined) items = items.filter(m => m.pricing.input_per_1m !== null && m.pricing.input_per_1m <= maxInput)
  if (maxOutput !== undefined) items = items.filter(m => m.pricing.output_per_1m !== null && m.pricing.output_per_1m <= maxOutput)
  if (tag) items = items.filter(m => m.tags.some(t => tag.includes(t.toLowerCase())))
  if (q) {
    const needle = q.toLowerCase()
    items = items.filter(m => [m.id, m.name, m.family, m.provider_id].some(v => v.toLowerCase().includes(needle)))
  }

  // Unknown values (no fixed price, unpublished context window) sort last in
  // both directions, so sort=-input_price starts with real prices.
  const key: Record<(typeof MODEL_SORTS)[number], (m: (typeof items)[number]) => string | number | null> = {
    name: m => m.name.toLowerCase(),
    provider: m => `${m.provider_id}\u0000${m.name.toLowerCase()}`,
    input_price: m => m.pricing.input_per_1m,
    output_price: m => m.pricing.output_per_1m,
    context_window: m => m.context_window,
  }
  const k = key[sort.field]
  const dir = sort.desc ? -1 : 1
  items.sort((a, b) => {
    const x = k(a), y = k(b)
    if (x === null) return y === null ? 0 : 1
    if (y === null) return -1
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)))
  })

  return list(ctx, paginate(items, page), {
    cache: "static",
    equivalent: {
      provider: provider?.join(","),
      family,
      status,
      modality,
      max_input_price: maxInput,
      max_output_price: maxOutput,
      tag: tag?.join(","),
      q,
      sort: sort.raw !== "provider" ? sort.raw : undefined,
      limit: page.limit !== 20 ? page.limit : undefined,
      cursor: p.string("cursor"),
    },
  })
}

async function getModel(ctx: Ctx): Promise<Response> {
  return json(toModel(await findModel(ctx, ctx.params.id)), { cache: "static" })
}

async function getPricing(ctx: Ctx): Promise<Response> {
  const m = await findModel(ctx, ctx.params.id)
  const t = m.pricing[0]
  return json(
    {
      model_id: m.id,
      model_name: m.name,
      provider_id: m.providerId,
      current: toPricing(t),
      history: m.pricing.map(toPricing),
      capabilities: {
        caching: price(t.cacheReadPricePer1M) !== null,
        batch: price(t.batchInputPricePer1M) !== null,
        reasoning: price(t.reasoningPricePer1M) !== null,
        audio_input: price(t.audioPricePer1M) !== null,
        image_input: !!t.imagePrice,
      },
      links: modelLinks(m),
    },
    { cache: "static" },
  )
}

// ─── Cost calculations (safe reads: GET or QUERY) ────────────────────────────

interface Usage {
  input_tokens: number
  output_tokens: number
  cache_read_tokens?: number
  cache_write_tokens?: number
  reasoning_tokens?: number
  audio_tokens?: number
  batch: boolean
}

const MAX_TOKENS = 1e12

function readUsage(p: Params, defaults?: { input: number; output: number }): Usage {
  const input = p.integer("input_tokens", { min: 0, max: MAX_TOKENS })
  const output = p.integer("output_tokens", { min: 0, max: MAX_TOKENS })
  if (!defaults) {
    if (input === undefined && !p.errors.some(e => e.name === "input_tokens")) p.fail("input_tokens", "is required")
    if (output === undefined && !p.errors.some(e => e.name === "output_tokens")) p.fail("output_tokens", "is required")
  }
  return {
    input_tokens: input ?? defaults?.input ?? 0,
    output_tokens: output ?? defaults?.output ?? 0,
    cache_read_tokens: p.integer("cache_read_tokens", { min: 0, max: MAX_TOKENS }),
    cache_write_tokens: p.integer("cache_write_tokens", { min: 0, max: MAX_TOKENS }),
    reasoning_tokens: p.integer("reasoning_tokens", { min: 0, max: MAX_TOKENS }),
    audio_tokens: p.integer("audio_tokens", { min: 0, max: MAX_TOKENS }),
    batch: p.boolean("batch") ?? false,
  }
}

function usageQuery(u: Usage): Record<string, string | number | boolean | undefined> {
  return { ...u, batch: u.batch || undefined }
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

function estimateFor(m: TokenomicsModel, u: Usage) {
  if (!hasFixedPrice(m)) {
    throw new HttpError(422, "invalid-parameters", `Model ${m.id} has no fixed price (it routes to other models).`, {
      errors: [{ name: "model", reason: `${m.id} has no fixed price` }],
    })
  }
  const { breakdown, totalCost } = computeEstimate(m, {
    modelId: m.id,
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_tokens,
    cacheWriteTokens: u.cache_write_tokens,
    reasoningTokens: u.reasoning_tokens,
    audioTokens: u.audio_tokens,
    useBatchPricing: u.batch,
  })
  return {
    model_id: m.id,
    model_name: m.name,
    provider_id: m.providerId,
    currency: "USD",
    total_cost: round6(totalCost),
    breakdown: breakdown.map(b => ({ component: b.component, tokens: b.tokens, price_per_1m: b.pricePerM, cost: round6(b.cost) })),
  }
}

async function estimate(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const modelId = p.string("model")
  if (!modelId && !p.errors.some(e => e.name === "model")) p.fail("model", "is required")
  const usage = readUsage(p)
  p.done()
  const m = await findModel(ctx, modelId!)
  const headers: Record<string, string> = {}
  if (ctx.method === "QUERY") headers["content-location"] = toUrl(ctx, { model: modelId, ...usageQuery(usage) })
  return json({ ...estimateFor(m, usage), usage }, { cache: "static", headers })
}

async function compare(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const ids = p.list("models", { max: 20 })
  if (!ids && !p.errors.some(e => e.name === "models")) p.fail("models", "is required")
  else if (ids && ids.length < 2) p.fail("models", "needs at least 2 model ids")
  const usage = readUsage(p)
  p.done()

  const all = await getAllModels(ctx.env)
  const notFoundIds: string[] = []
  const unpriced: string[] = []
  const estimates = []
  for (const id of ids!) {
    const m = all.find(x => x.id === canonicalModelId(id))
    if (!m) notFoundIds.push(id)
    else if (!hasFixedPrice(m)) unpriced.push(id)
    else estimates.push(estimateFor(m, usage))
  }
  if (estimates.length === 0) throw notFound(`None of the models could be priced: ${ids!.join(", ")}.`)
  estimates.sort((a, b) => a.total_cost - b.total_cost)

  const headers: Record<string, string> = {}
  if (ctx.method === "QUERY") headers["content-location"] = toUrl(ctx, { models: ids!.join(","), ...usageQuery(usage) })
  return json(
    {
      usage,
      currency: "USD",
      estimates,
      cheapest_model_id: estimates[0].model_id,
      most_expensive_model_id: estimates[estimates.length - 1].model_id,
      not_found: notFoundIds,
      unpriced,
    },
    { cache: "static", headers },
  )
}

async function cheapest(ctx: Ctx): Promise<Response> {
  const p = Params.from(ctx)
  const usage = readUsage(p, { input: 1_000_000, output: 100_000 })
  const provider = p.list("provider")?.map(canonicalProvider)
  const modality = p.oneOf("modality", MODALITIES)
  const status = p.string("status")?.toLowerCase() ?? "active"
  const minContext = p.integer("min_context", { min: 0 })
  const page = p.page({ defaultLimit: 10, maxLimit: 100 })
  p.done()

  let candidates = (await getAllModels(ctx.env)).filter(hasFixedPrice)
  if (provider) candidates = candidates.filter(m => provider.includes(m.providerId))
  if (status !== "any") candidates = candidates.filter(m => m.status === status)
  if (modality) candidates = candidates.filter(m => (m.modalities.input as string[]).includes(modality) || (m.modalities.output as string[]).includes(modality))
  if (minContext !== undefined) candidates = candidates.filter(m => m.contextWindow >= minContext)

  const ranked = candidates
    .map(m => ({ ...estimateFor(m, usage), context_window: m.contextWindow || null, links: modelLinks(m) }))
    .sort((a, b) => a.total_cost - b.total_cost || a.model_id.localeCompare(b.model_id))

  return list(ctx, paginate(ranked, page), {
    cache: "static",
    extra: { usage },
    equivalent: {
      ...usageQuery(usage),
      provider: provider?.join(","),
      modality,
      status: status !== "active" ? status : undefined,
      min_context: minContext,
      limit: page.limit !== 10 ? page.limit : undefined,
      cursor: p.string("cursor"),
    },
  })
}

function toUrl(ctx: Ctx, flat: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(flat)) if (v !== undefined && v !== "") qs.set(k, String(v))
  return `${ctx.url.pathname}?${qs}`
}

export const tokenomicsGroup: GroupInfo = {
  id: "tokenomics",
  category: "data",
  name: "Tokenomics",
  description: "LLM pricing per provider and model, with cost estimates and comparisons.",
  resources: [
    { href: `${BASE}/providers`, methods: ["GET"], description: "Providers" },
    { href: `${BASE}/providers/{id}`, methods: ["GET"], description: "One provider" },
    { href: `${BASE}/models`, methods: ["GET", "QUERY"], description: "Models with current pricing, filterable" },
    { href: `${BASE}/models/{id}`, methods: ["GET"], description: "One model with pricing history" },
    { href: `${BASE}/models/{id}/pricing`, methods: ["GET"], description: "Pricing and capabilities for one model" },
    { href: `${BASE}/estimate`, methods: ["GET", "QUERY"], description: "Cost of a workload on one model" },
    { href: `${BASE}/compare`, methods: ["GET", "QUERY"], description: "Cost of a workload across models" },
    { href: `${BASE}/cheapest`, methods: ["GET", "QUERY"], description: "Models ranked by cost for a workload" },
  ],
}

export function mountTokenomics(r: Router): void {
  r.get(BASE, ctx => groupIndex(ctx, tokenomicsGroup))
  r.get(`${BASE}/providers`, listProviders)
  r.get(`${BASE}/providers/:id`, getProvider)
  r.read(`${BASE}/models`, listModels)
  r.get(`${BASE}/models/:id`, getModel)
  r.get(`${BASE}/models/:id/pricing`, getPricing)
  r.read(`${BASE}/estimate`, estimate)
  r.read(`${BASE}/compare`, compare)
  r.read(`${BASE}/cheapest`, cheapest)
}
