import { HttpError, Params, json, list, notFound, paginate, readJson, type Ctx, type Router } from "../../lib/http"
import { ifMatchAccepts } from "../../lib/etag"
import { clientKey } from "../../lib/middleware"
import { groupIndex, type GroupInfo } from "../common"
import { ENGINES, type Engine } from "./engines"

// Game sessions live in D1 so the server, not the client, owns the state:
// clients cannot rewrite the score, and any client can resume by id.

const BASE = "/v1/games"
const TTL_MS = 24 * 60 * 60 * 1000

const SCHEMA = `CREATE TABLE IF NOT EXISTS game_sessions (
  id TEXT PRIMARY KEY,
  game TEXT NOT NULL,
  status TEXT NOT NULL,
  state TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)`

// The table is created on first use per isolate, so a deploy does not need a
// separate migration step. schema.sql has the same statement.
let schemaReady: Promise<unknown> | null = null
function ensureSchema(db: D1Database): Promise<unknown> {
  schemaReady ??= db
    .batch([db.prepare(SCHEMA), db.prepare("CREATE INDEX IF NOT EXISTS idx_game_sessions_expires ON game_sessions(expires_at)")])
    .catch(err => {
      schemaReady = null
      throw err
    })
  return schemaReady
}

interface Row {
  id: string
  game: string
  status: "in_progress" | "finished"
  state: string
  events: string
  version: number
  created_at: string
  updated_at: string
  expires_at: string
}

// Every create, move and delete is a D1 write, and sessions are anonymous,
// so writes are limited per client IP by the GAME_WRITES rate limiter
// (wrangler.toml). The isolate-local limiter in middleware is not enough on
// its own: each isolate counts separately.
async function limitWrites(ctx: Ctx): Promise<void> {
  const limiter = ctx.env.GAME_WRITES
  if (!limiter) return
  const ip = clientKey(ctx.req.headers.get("cf-connecting-ip") || "local")
  const { success } = await limiter.limit({ key: ip })
  if (!success) {
    throw new HttpError(429, "rate-limited", "Too many game moves or new sessions from this address. Wait a minute.", {}, { "retry-after": "60" })
  }
}

function engineOr404(id: string): Engine<unknown> {
  const e = Object.hasOwn(ENGINES, id) ? ENGINES[id] : undefined
  if (!e) throw notFound(`No game ${id}. Games: ${Object.keys(ENGINES).join(", ")}.`)
  return e
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("")
}

function etag(row: Row): string {
  return `"${row.id}-v${row.version}"`
}

function present(engine: Engine<unknown>, row: Row) {
  const state = JSON.parse(row.state)
  const outcome = engine.outcome(state)
  const self = `${BASE}/${engine.id}/sessions/${row.id}`
  return {
    id: row.id,
    game: engine.id,
    status: row.status,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    expires_at: row.expires_at,
    state: engine.view(state),
    result: outcome.finished ? { winner: outcome.winner, summary: outcome.summary } : null,
    summary: outcome.summary,
    last_events: JSON.parse(row.events),
    links: { self, moves: `${self}/moves`, game: `${BASE}/${engine.id}` },
  }
}

function sessionResponse(engine: Engine<unknown>, row: Row, status = 200, extra: Record<string, string> = {}): Response {
  // no-transform: Cloudflare compresses responses and then weakens strong ETags
  // (W/"..."), which can never satisfy If-Match. Session bodies are small.
  return json(present(engine, row), { status, headers: { etag: etag(row), "cache-control": "no-store, no-transform", ...extra } })
}

async function load(ctx: Ctx, engine: Engine<unknown>): Promise<Row> {
  await ensureSchema(ctx.env.DB)
  const row = await ctx.env.DB.prepare("SELECT * FROM game_sessions WHERE id = ? AND game = ?")
    .bind(ctx.params.id, engine.id)
    .first<Row>()
  if (!row || Date.parse(row.expires_at) < Date.now()) throw notFound(`No ${engine.id} session ${ctx.params.id}. Sessions expire 24 hours after the last move.`)
  return row
}

function catalog(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const page = p.page()
  p.done()
  const items = Object.values(ENGINES).map(e => ({
    id: e.id,
    name: e.name,
    description: e.description,
    links: { self: `${BASE}/${e.id}`, sessions: `${BASE}/${e.id}/sessions` },
  }))
  return list(ctx, paginate(items, page), { cache: "static" })
}

function game(ctx: Ctx): Response {
  const e = engineOr404(ctx.params.game)
  return json(
    {
      id: e.id,
      name: e.name,
      description: e.description,
      rules: e.rules,
      session_options: e.options,
      move_fields: e.move,
      links: { self: `${BASE}/${e.id}`, sessions: `${BASE}/${e.id}/sessions` },
    },
    { cache: "static" },
  )
}

async function create(ctx: Ctx): Promise<Response> {
  const engine = engineOr404(ctx.params.game)
  await limitWrites(ctx)
  const body = await readJson(ctx.req, { optional: true })
  const { state, events } = engine.create(Params.fromValues(body, true))
  const now = new Date()
  const row: Row = {
    id: newId(),
    game: engine.id,
    status: engine.outcome(state).finished ? "finished" : "in_progress",
    state: JSON.stringify(state),
    events: JSON.stringify(events),
    version: 1,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + TTL_MS).toISOString(),
  }
  await ensureSchema(ctx.env.DB)
  await ctx.env.DB.prepare(
    "INSERT INTO game_sessions (id, game, status, state, events, version, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(row.id, row.game, row.status, row.state, row.events, row.version, row.created_at, row.updated_at, row.expires_at)
    .run()
  return sessionResponse(engine, row, 201, { location: `${BASE}/${engine.id}/sessions/${row.id}` })
}

async function get(ctx: Ctx): Promise<Response> {
  const engine = engineOr404(ctx.params.game)
  return sessionResponse(engine, await load(ctx, engine))
}

async function move(ctx: Ctx): Promise<Response> {
  const engine = engineOr404(ctx.params.game)
  await limitWrites(ctx)
  const body = await readJson(ctx.req)
  const row = await load(ctx, engine)
  const ifMatch = ctx.req.headers.get("if-match")
  if (ifMatch && !ifMatchAccepts(ifMatch, etag(row))) {
    throw new HttpError(412, "precondition-failed", `Session is at version ${row.version}.`, { current_version: row.version })
  }
  if (row.status === "finished") {
    throw new HttpError(409, "game-finished", `This ${engine.id} game is over: ${engine.outcome(JSON.parse(row.state)).summary}.`)
  }

  const { state, events } = engine.play(JSON.parse(row.state), Params.fromValues(body, true))
  const now = new Date()
  const next: Row = {
    ...row,
    status: engine.outcome(state).finished ? "finished" : "in_progress",
    state: JSON.stringify(state),
    events: JSON.stringify(events),
    version: row.version + 1,
    updated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + TTL_MS).toISOString(),
  }
  // Optimistic concurrency: only the writer that saw the current version wins.
  const res = await ctx.env.DB.prepare(
    "UPDATE game_sessions SET status = ?, state = ?, events = ?, version = ?, updated_at = ?, expires_at = ? WHERE id = ? AND version = ?",
  )
    .bind(next.status, next.state, next.events, next.version, next.updated_at, next.expires_at, row.id, row.version)
    .run()
  if (!res.meta.changes) throw new HttpError(409, "conflict", "Another move landed first. Fetch the session and retry.")
  return sessionResponse(engine, next)
}

async function remove(ctx: Ctx): Promise<Response> {
  const engine = engineOr404(ctx.params.game)
  await limitWrites(ctx)
  await load(ctx, engine)
  await ctx.env.DB.prepare("DELETE FROM game_sessions WHERE id = ?").bind(ctx.params.id).run()
  return new Response(null, { status: 204 })
}

export async function purgeExpiredSessions(db: D1Database): Promise<void> {
  await ensureSchema(db)
  await db.prepare("DELETE FROM game_sessions WHERE expires_at < ?").bind(new Date().toISOString()).run()
}

export const gamesGroup: GroupInfo = {
  id: "games",
  category: "play",
  name: "Games",
  description: "Turn-based games as sessions: create a session, post moves, read the state.",
  resources: [
    { href: `${BASE}/catalog`, methods: ["GET"], description: "Available games" },
    { href: `${BASE}/{game}`, methods: ["GET"], description: "Rules, session options and move fields" },
    { href: `${BASE}/{game}/sessions`, methods: ["POST"], description: "Start a session" },
    { href: `${BASE}/{game}/sessions/{id}`, methods: ["GET", "DELETE"], description: "Session state" },
    { href: `${BASE}/{game}/sessions/{id}/moves`, methods: ["POST"], description: "Make a move" },
  ],
}

export function mountGames(r: Router): void {
  r.get(BASE, ctx => groupIndex(ctx, gamesGroup))
  r.get(`${BASE}/catalog`, catalog)
  r.get(`${BASE}/:game`, game)
  r.post(`${BASE}/:game/sessions`, create)
  r.get(`${BASE}/:game/sessions/:id`, get)
  r.delete(`${BASE}/:game/sessions/:id`, remove)
  r.post(`${BASE}/:game/sessions/:id/moves`, move)
}
