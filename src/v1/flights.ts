import { upstreams } from "../lib/env"
import { HttpError, Params, list, paginate, type Ctx, type Router } from "../lib/http"
import { fetchLatestFlights, type Flight } from "../flights"
import { AIRPORTS, findAirport, haversineKm } from "./airports"
import { groupIndex, iso, pick, type GroupInfo } from "./common"

const BASE = "/v1/flights"

interface Snapshot {
  summary: Record<string, unknown>
  flights: Flight[]
}

// The upstream snapshot is regenerated every few minutes; keep one per isolate
// for 60 seconds.
let cached: { at: number; value: Promise<Snapshot> } | null = null

function loadSnapshot(url: string): Promise<Snapshot> {
  if (cached && Date.now() - cached.at < 60_000) return cached.value
  const value = fetchLatestFlights(url)
  cached = { at: Date.now(), value }
  value.catch(() => (cached = null))
  return value
}

export interface Position {
  icao24: string
  callsign: string
  airline: string | null
  origin_country: string
  lat: number | null
  lon: number | null
  altitude_m: number | null
  velocity_ms: number | null
  heading_deg: number | null
  on_ground: boolean
  airport: string | null
  observed_at: string | null
  distance_km?: number
}

function toPosition(f: Flight): Position {
  const known = (s: string) => (s && s.toLowerCase() !== "unknown" ? s : null)
  return {
    icao24: f.icao24,
    callsign: (f.callsign || "").trim(),
    airline: known(f.airline),
    origin_country: f.origin_country,
    lat: f.lat,
    lon: f.lon,
    altitude_m: f.altitude,
    velocity_ms: f.velocity,
    heading_deg: f.heading,
    on_ground: f.on_ground,
    airport: known(f.airport),
    observed_at: iso(f.timestamp),
  }
}

const FIELDS = ["icao24", "callsign", "airline", "origin_country", "lat", "lon", "altitude_m", "velocity_ms", "heading_deg", "on_ground", "airport", "observed_at", "distance_km"] as const
const SORTS = ["altitude_m", "velocity_ms", "heading_deg", "callsign", "airline", "observed_at", "distance_km"] as const

// QUERY bodies may use nested objects; flatten them into the GET names so
// both methods share one validation path and Content-Location can be built.
function flattenBody(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body }
  for (const [key, min, max] of [["altitude", "min_altitude", "max_altitude"], ["speed", "min_speed", "max_speed"], ["heading", "min_heading", "max_heading"]] as const) {
    const v = body[key]
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const r = v as Record<string, unknown>
      delete out[key]
      if (r.min !== undefined) out[min] = r.min
      if (r.max !== undefined) out[max] = r.max
    }
  }
  const bbox = body.bbox
  if (bbox && typeof bbox === "object" && !Array.isArray(bbox)) {
    const b = bbox as Record<string, unknown>
    out.bbox = [b.south, b.west, b.north, b.east].join(",")
  }
  const near = body.near
  if (near && typeof near === "object" && !Array.isArray(near)) {
    const n = near as Record<string, unknown>
    out.near = n.airport ?? `${n.lat},${n.lon}`
    if (n.radius_km !== undefined) out.radius_km = n.radius_km
  }
  return out
}

function readNear(p: Params): { lat: number; lon: number; label: string } | undefined {
  const v = p.string("near")
  if (!v) return undefined
  const coords = v.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/)
  if (coords) {
    const lat = Number(coords[1]), lon = Number(coords[2])
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return p.fail("near", "coordinates out of range")
    return { lat, lon, label: v }
  }
  const a = findAirport(v)
  if (!a) return p.fail("near", `unknown airport ${v}; see ${BASE}/airports, or pass lat,lon`)
  return { lat: a.lat, lon: a.lon, label: a.iata }
}

function readBbox(p: Params): [number, number, number, number] | undefined {
  const v = p.string("bbox")
  if (!v) return undefined
  const parts = v.split(",").map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) return p.fail("bbox", "must be south,west,north,east")
  const [s, w, n, e] = parts
  if (s < -90 || n > 90 || w < -180 || e > 180 || s > n) return p.fail("bbox", "coordinates out of range")
  return [s, w, n, e]
}

function inRange(v: number | null, min?: number, max?: number): boolean {
  if (min === undefined && max === undefined) return true
  if (v === null) return false
  return (min === undefined || v >= min) && (max === undefined || v <= max)
}

async function positions(ctx: Ctx): Promise<Response> {
  const p = ctx.query ? Params.fromValues(flattenBody(ctx.query), true) : Params.from(ctx)
  const near = readNear(p)
  const radius = p.number("radius_km", { min: 1, max: 1000 }) ?? 50
  const bbox = readBbox(p)
  const airline = p.string("airline")
  const callsign = p.string("callsign")
  const country = p.string("country")
  const airport = p.string("airport")
  const onGround = p.boolean("on_ground")
  const minAlt = p.number("min_altitude")
  const maxAlt = p.number("max_altitude")
  const minSpeed = p.number("min_speed", { min: 0 })
  const maxSpeed = p.number("max_speed", { min: 0 })
  const minHeading = p.number("min_heading", { min: 0, max: 360 })
  const maxHeading = p.number("max_heading", { min: 0, max: 360 })
  const q = p.string("q")
  const sort = p.sort("sort", SORTS, near ? "distance_km" : "callsign")
  const fields = p.list("fields", { allowed: FIELDS })
  const page = p.page({ defaultLimit: 50, maxLimit: 500 })
  p.done()
  if (sort.field === "distance_km" && !near) {
    throw new HttpError(422, "invalid-parameters", "sort: distance_km needs near", { errors: [{ name: "sort", reason: "distance_km needs near" }] })
  }

  let snap: Snapshot
  try {
    snap = await loadSnapshot(upstreams(ctx.env).flights)
  } catch (err) {
    throw new HttpError(502, "upstream-unavailable", `The flight snapshot could not be fetched: ${err instanceof Error ? err.message : String(err)}`)
  }

  const has = (v: string | null, needle?: string) => !needle || (v ?? "").toLowerCase().includes(needle.toLowerCase())
  let items = snap.flights.map(toPosition).filter(f =>
    has(f.callsign, callsign) &&
    has(f.airline, airline) &&
    has(f.origin_country, country) &&
    (!airport || (f.airport ?? "").toLowerCase() === airport.toLowerCase()) &&
    (onGround === undefined || f.on_ground === onGround) &&
    inRange(f.altitude_m, minAlt, maxAlt) &&
    inRange(f.velocity_ms, minSpeed, maxSpeed) &&
    inRange(f.heading_deg, minHeading, maxHeading) &&
    (!q || [f.callsign, f.airline, f.origin_country, f.airport].some(v => has(v, q))) &&
    (!bbox || (f.lat !== null && f.lon !== null && f.lat >= bbox[0] && f.lat <= bbox[2] && f.lon >= bbox[1] && f.lon <= bbox[3])),
  )
  if (near) {
    items = items
      .filter(f => f.lat !== null && f.lon !== null)
      .map(f => ({ ...f, distance_km: Math.round(haversineKm(near.lat, near.lon, f.lat!, f.lon!) * 10) / 10 }))
      .filter(f => f.distance_km! <= radius)
  }

  const dir = sort.desc ? -1 : 1
  items.sort((a, b) => {
    const x = a[sort.field as keyof Position], y = b[sort.field as keyof Position]
    if (x === null || x === undefined) return 1
    if (y === null || y === undefined) return -1
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)))
  })

  const result = paginate(items, page)
  const s = snap.summary
  return list(ctx, { ...result, data: result.data.map(f => pick(f as unknown as Record<string, unknown>, fields)) }, {
    cache: "live",
    extra: {
      snapshot: {
        generated_at: iso(s.generated_at as string),
        total_flights: s.total_flights ?? null,
        airborne: s.airborne ?? null,
        on_ground: s.on_ground ?? null,
        unique_airlines: s.unique_airlines ?? null,
        unique_airports: s.unique_airports ?? null,
      },
    },
    equivalent: {
      near: near ? p.string("near") : undefined,
      radius_km: near && radius !== 50 ? radius : undefined,
      bbox: bbox?.join(","),
      airline,
      callsign,
      country,
      airport,
      on_ground: onGround,
      min_altitude: minAlt,
      max_altitude: maxAlt,
      min_speed: minSpeed,
      max_speed: maxSpeed,
      min_heading: minHeading,
      max_heading: maxHeading,
      q,
      sort: p.string("sort") ? sort.raw : undefined,
      fields: fields?.join(","),
      limit: page.limit !== 50 ? page.limit : undefined,
      cursor: p.string("cursor"),
    },
  })
}

function airports(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const q = p.string("q")
  const page = p.page({ defaultLimit: 50, maxLimit: 100 })
  p.done()
  let items = AIRPORTS
  if (q) {
    const n = q.toLowerCase()
    items = items.filter(a => [a.iata, a.icao, a.name, a.city].some(v => v.toLowerCase().includes(n)))
  }
  return list(ctx, paginate(items, page), { cache: "static" })
}

export const flightsGroup: GroupInfo = {
  id: "flights",
  category: "data",
  name: "Flight Observatory",
  description: "Aircraft positions from the latest OpenSky snapshot, filterable by area, airline and flight state.",
  resources: [
    { href: `${BASE}/positions`, methods: ["GET", "QUERY"], description: "Aircraft positions, filterable" },
    { href: `${BASE}/airports`, methods: ["GET"], description: "Airports that `near` understands" },
  ],
}

export function mountFlights(r: Router): void {
  r.get(BASE, ctx => groupIndex(ctx, flightsGroup))
  r.read(`${BASE}/positions`, positions)
  r.get(`${BASE}/airports`, airports)
}
