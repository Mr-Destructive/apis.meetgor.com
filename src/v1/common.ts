import { json, type Ctx } from "../lib/http"

export interface ResourceLink {
  href: string
  methods: string[]
  description: string
}

// Categories group the API for people and tools: the index filters on them and
// the docs group operations under them. A group belongs to exactly one.
export const CATEGORIES = {
  me: "About me: profile, links, newsletter, books",
  products: "Standalone products with their own data",
  blog: "Writing: the tech blog and the Myths to Meaning blog",
  data: "Live data feeds and calculators",
  play: "Games, quizzes and drills",
  tools: "Stateless utilities that transform what you send",
  projects: "A registry of everything built, with status and links",
} as const
export type Category = keyof typeof CATEGORIES

export interface GroupInfo {
  id: string
  name: string
  description: string
  category: Category
  resources: ResourceLink[]
}

export function groupIndex(_ctx: Ctx, g: GroupInfo): Response {
  return json(
    {
      ...g,
      links: { self: `/v1/${g.id}`, docs: `/v1/${g.id}/docs`, openapi: `/v1/${g.id}/openapi.json` },
    },
    { cache: "static" },
  )
}

// Converts an epoch-ms or date string into ISO 8601, or null.
export function iso(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null
  const t = typeof value === "number" ? value : Date.parse(value)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export function pick<T extends Record<string, unknown>>(obj: T, fields: readonly string[] | undefined): Partial<T> {
  if (!fields) return obj
  const out: Record<string, unknown> = {}
  for (const f of fields) out[f] = obj[f]
  return out as Partial<T>
}
