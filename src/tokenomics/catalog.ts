// One clean catalogue out of three sources. The curated seed, the OpenRouter
// scrape and the news scrape each name providers their own way: OpenRouter
// uses its URL slugs (x-ai, mistralai, meta-llama) and prefixes router
// aliases with "~" (~anthropic/claude-sonnet-latest). Clients should not have
// to know that, so every model is normalized here, once, and every provider a
// model points at gets a provider entry.

import { newsModels } from "./news-models"
import { orModels } from "./or-models"
import { models as curated, providers as curatedProviders, type PricingTier, type TokenomicsModel, type TokenomicsProvider } from "./seed"

// OpenRouter slug -> curated provider id.
const PROVIDER_ALIASES: Record<string, string> = {
  "x-ai": "xai",
  mistralai: "mistral",
  "meta-llama": "meta",
}

export function canonicalProvider(raw: string): string {
  const id = raw.replace(/^~/, "").toLowerCase()
  return PROVIDER_ALIASES[id] ?? id
}

// Old ids carried the "~" of router aliases (or-~anthropic-claude-...).
export function canonicalModelId(raw: string): string {
  return raw.replace(/^or-~/, "or-")
}

// Prices are scraped as per-token strings and multiplied by a million, which
// leaves float noise (0.19999999999999998). Twelve significant digits keeps
// every real price and drops the noise.
function clean(n: number | undefined): number | undefined {
  return n === undefined ? undefined : Number(n.toPrecision(12))
}

function cleanTier(t: PricingTier): PricingTier {
  return {
    ...t,
    inputPricePer1M: clean(t.inputPricePer1M)!,
    outputPricePer1M: clean(t.outputPricePer1M)!,
    cacheReadPricePer1M: clean(t.cacheReadPricePer1M),
    cacheWritePricePer1M: clean(t.cacheWritePricePer1M),
    reasoningPricePer1M: clean(t.reasoningPricePer1M),
    batchInputPricePer1M: clean(t.batchInputPricePer1M),
    batchOutputPricePer1M: clean(t.batchOutputPricePer1M),
    audioPricePer1M: clean(t.audioPricePer1M),
  }
}

function normalize(m: TokenomicsModel): TokenomicsModel {
  const providerId = canonicalProvider(m.providerId)
  return {
    ...m,
    id: canonicalModelId(m.id),
    // The source is in tags (openrouter) and pricing.source; it does not
    // belong in the display name.
    name: m.name.replace(/^\[OR\]\s*/, ""),
    providerId,
    // OpenRouter has no family, so the scraper used the provider slug.
    family: m.family === m.providerId ? providerId : m.family,
    pricing: m.pricing.map(cleanTier),
  }
}

let cache: { models: TokenomicsModel[]; providers: TokenomicsProvider[] } | null = null

function build() {
  const models = [...curated, ...orModels, ...newsModels].map(normalize)
  // Keep the first model per id: curated beats scraped.
  const seen = new Set<string>()
  const unique = models.filter(m => (seen.has(m.id) ? false : (seen.add(m.id), true)))

  const providers = [...curatedProviders]
  const known = new Set(providers.map(p => p.id))
  for (const m of unique) {
    if (known.has(m.providerId)) continue
    known.add(m.providerId)
    providers.push(inferProvider(m.providerId, unique))
  }
  return { models: unique, providers }
}

// A provider known only from OpenRouter. Its display name is the prefix
// OpenRouter puts on model names ("Tencent: Hy4" -> "Tencent").
function inferProvider(id: string, models: TokenomicsModel[]): TokenomicsProvider & { curated?: false } {
  const prefixes = models.filter(m => m.providerId === id).map(m => m.name.match(/^([^:]{2,40}):\s/)?.[1]).filter(Boolean) as string[]
  const name = prefixes[0] ?? id.split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" ")
  return {
    id,
    name,
    description: `${name} models listed on OpenRouter.`,
    website: "",
    pricingUrl: "https://openrouter.ai/models",
    countryCode: "",
    status: "active",
  }
}

export function catalogModels(): TokenomicsModel[] {
  return (cache ??= build()).models
}

export function catalogProviders(): TokenomicsProvider[] {
  return (cache ??= build()).providers
}

export function isCuratedProvider(id: string): boolean {
  return curatedProviders.some(p => p.id === id)
}
