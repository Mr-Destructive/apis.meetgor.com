import { json, type Ctx } from "../lib/http"

export interface ResourceLink {
  href: string
  methods: string[]
  description: string
}

export interface GroupInfo {
  id: string
  name: string
  description: string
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
