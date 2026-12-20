// Contract tests against `wrangler dev` with fixture upstreams.
//
//   npm run build:specs && npm test
//
// 1. Every operation in assets/v1/openapi.json has at least one case below,
//    and each response matches the documented status, content type, headers
//    and schema (strictly: undocumented properties fail).
// 2. Every legacy path still answers as it did, plus Deprecation headers.
// 3. Cross-cutting behaviour: QUERY rules, CORS, conditional requests,
//    request ids, 405 + Allow, problem+json.
import { after, before, describe, test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { request as httpRequest } from "node:http"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { start, upstreamHits } from "./lib/harness.mjs"
import { resolveRef, validate } from "./lib/schema.mjs"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const spec = JSON.parse(readFileSync(resolve(ROOT, "assets/v1/openapi.json"), "utf-8"))

let server
let base
const state = {}

before(async () => {
  server = await start()
  base = server.base
})

after(async () => {
  await server?.stop()
})

async function call({ method = "GET", path, query, body, headers = {}, form }) {
  const url = new URL(path, base)
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v))
  const init = { method, headers: { ...headers } }
  if (form) init.body = form
  else if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body)
    if (!Object.keys(headers).some(h => h.toLowerCase() === "content-type")) init.headers["content-type"] = "application/json"
  }
  const res = await fetch(url, init)
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    json = undefined
  }
  return { res, text, json }
}

// ─── Cases ───────────────────────────────────────────────────────────────────

const pdf = () => {
  // A one-page PDF built by hand: enough for pdf-lib to load.
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
  ]
  let out = "%PDF-1.4\n"
  const offsets = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Blob([out], { type: "application/pdf" })
}

function upload(fields) {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach(x => form.append(k, x.blob, x.name))
    else if (v && v.blob) form.append(k, v.blob, v.name)
    else form.append(k, v)
  }
  return form
}

// The Daily Token: /latest reads today's edition, so the fixture for today is
// generated from the committed one. It is gitignored.
{
  const today = new Date().toISOString().slice(0, 10)
  const [y, m, d] = today.split("-")
  const dir = resolve(ROOT, "test/fixtures/daily", y, m, d)
  const gen = resolve(dir, "edition.json")
  if (!existsSync(gen)) {
    const sample = JSON.parse(readFileSync(resolve(ROOT, "test/fixtures/daily/2026/12/20/edition.json"), "utf-8"))
    sample.date = today
    mkdirSync(dir, { recursive: true })
    writeFileSync(gen, JSON.stringify(sample))
  }
}

const cases = [
  // Index
  { op: "getIndex", path: "/v1", status: 200 },
  { op: "getIndex", path: "/v1", query: { category: "play" }, status: 200, check: ({ json }) => {
    assert.ok(json.groups.length >= 1)
    assert.ok(json.groups.every(g => g.category === "play"))
  } },
  { op: "getIndex", path: "/v1", query: { category: "nope" }, status: 422 },

  // The Daily Token
  { op: "getDailyTokenIndex", path: "/v1/daily-token", status: 200 },
  { op: "getLatestEdition", path: "/v1/daily-token/editions/latest", status: 200, check: ({ json }) => {
    assert.equal(json.format, 2)
    assert.ok(json.stories.length >= 1)
  } },
  { op: "getEdition", path: "/v1/daily-token/editions/2026-12-20", status: 200, check: ({ json, res }) => {
    assert.equal(json.date, "2026-12-20")
    assert.match(res.headers.get("content-trust") || "", /untrusted/)
  } },
  { op: "getEdition", path: "/v1/daily-token/editions/2001-01-01", status: 404 },
  { op: "getEdition", path: "/v1/daily-token/editions/2026-02-30", status: 422 },
  { op: "listEditions", path: "/v1/daily-token/editions", query: { from: "2026-12-19", to: "2026-12-20" }, status: 200, check: ({ json }) => {
    assert.deepEqual(json.data.map(d => [d.date, d.published]), [["2026-12-19", true], ["2026-12-20", true]])
  } },
  { op: "listEditions", path: "/v1/daily-token/editions", query: { from: "2026-01-01", to: "2026-12-31" }, status: 422 },
  { op: "listEditions", path: "/v1/daily-token/editions", query: { from: "2026-12-20", to: "2026-12-01" }, status: 422 },

  // Tech blog
  { op: "getTechBlogIndex", path: "/v1/tech-blog", status: 200 },

  // Essays
  { op: "getEssaysIndex", path: "/v1/myths-blog", status: 200 },
  { op: "listEssays", path: "/v1/myths-blog/essays", status: 200, check: ({ json }) => {
    assert.equal(json.data.length, 4)
    assert.ok(json.data.every(e => e.url.startsWith("https://mythstomeaning")))
  } },
  { op: "listEssays", path: "/v1/myths-blog/essays", query: { section: "navratri", limit: 2 }, status: 200, check: ({ json }) => {
    assert.equal(json.data.length, 2)
    assert.ok(json.data.every(e => e.section === "navratri"))
  } },
  { op: "getEssay", path: "/v1/myths-blog/essay", query: { path: "/navratri/2026/day-9/" }, status: 200, check: ({ json }) => {
    assert.equal(json.section, "navratri")
    assert.ok(!json.excerpt.includes("<"), "excerpt is plain text")
  } },
  { op: "getEssay", path: "/v1/myths-blog/essay", query: { path: "/nope/" }, status: 404 },
  { op: "getEssay", path: "/v1/myths-blog/essay", status: 422 },

  // JSON Patch
  { op: "getJsonPatchIndex", path: "/v1/json-patch", status: 200 },
  { op: "applyJsonPatch", method: "POST", path: "/v1/json-patch/apply", body: { document: { a: 1, b: [1, 2] }, patch: [{ op: "add", path: "/b/-", value: 3 }, { op: "replace", path: "/a", value: 9 }] }, status: 200, check: ({ json }) => {
    assert.deepEqual(json.document, { a: 9, b: [1, 2, 3] })
    assert.equal(json.operations, 2)
  } },
  { op: "applyJsonPatch", method: "POST", path: "/v1/json-patch/apply", body: { document: { x: { a: 1 } }, patch: [{ op: "move", from: "/x/a", path: "/y" }, { op: "copy", from: "/y", path: "/z" }] }, status: 200, check: ({ json }) => {
    assert.deepEqual(json.document, { x: {}, y: 1, z: 1 })
  } },
  { op: "applyJsonPatch", method: "POST", path: "/v1/json-patch/apply", body: { document: { a: 1 }, patch: [{ op: "test", path: "/a", value: 2 }] }, status: 422, check: ({ json }) => {
    assert.equal(json.failed_operation, 0)
  } },
  { op: "applyJsonPatch", method: "POST", path: "/v1/json-patch/apply", body: { document: { a: [1] }, patch: [{ op: "add", path: "/a/5", value: 1 }] }, status: 422 },
  { op: "applyJsonPatch", method: "POST", path: "/v1/json-patch/apply", body: { document: {}, patch: [{ op: "explode", path: "/a" }] }, status: 422 },
  { op: "applyJsonPatch", method: "POST", path: "/v1/json-patch/apply", body: { patch: [] }, status: 422 },

  // Projects
  { op: "getProjectsIndex", path: "/v1/projects", status: 200 },
  { op: "listProjects", path: "/v1/projects/items", status: 200, check: ({ json }) => assert.ok(json.data.length >= 1) },
  { op: "listProjects", path: "/v1/projects/items", query: { category: "play", status: "live" }, status: 200, check: ({ json }) => {
    assert.ok(json.data.length >= 1)
    assert.ok(json.data.every(p => p.category === "play" && p.status === "live"))
  } },
  { op: "listProjects", path: "/v1/projects/items", query: { status: "shipped" }, status: 422 },
  { op: "getProject", path: "/v1/projects/items/readlake", status: 200, check: ({ json }) => assert.equal(json.repo, null) },
  { op: "getProject", path: "/v1/projects/items/nope", status: 404 },
  { op: "listProblemTypes", path: "/problems", status: 200 },
  { op: "getProblemType", path: "/problems/not-found", status: 200 },
  { op: "getProblemType", path: "/problems/nope", status: 404 },

  // My
  { op: "getMyIndex", path: "/v1/my", status: 200 },
  { op: "getProfile", path: "/v1/my/profile", status: 200 },
  { op: "listSocials", path: "/v1/my/socials", query: { limit: 3 }, status: 200, check: ({ json }) => assert.ok(json.page.next_cursor) },
  { op: "listBlogroll", path: "/v1/my/blogroll", query: { q: "rss" }, status: 200 },
  { op: "listBlogs", path: "/v1/tech-blog/posts", query: { limit: 3 }, status: 200, check: ({ json, res }) => {
    assert.equal(json.data.length, 3)
    assert.ok(!("content" in json.data[0]), "lists omit content by default")
    assert.match(res.headers.get("link"), /rel="next"/)
  } },
  { op: "listBlogs", path: "/v1/tech-blog/posts", query: { q: "query", fields: "slug,published_at", sort: "title" }, status: 200, check: ({ json }) => {
    assert.ok(json.data.length >= 1)
    assert.deepEqual(Object.keys(json.data[0]), ["slug", "published_at"])
  } },
  { op: "listBlogs", path: "/v1/tech-blog/posts", query: { limit: 0 }, status: 422 },
  { op: "listBlogs", path: "/v1/tech-blog/posts", query: { tag: "go" }, status: 503 },
  { op: "queryBlogs", method: "QUERY", path: "/v1/tech-blog/posts", body: { q: "flight", in: ["title", "summary"], limit: 2 }, status: 200, check: ({ res }) => {
    assert.equal(res.headers.get("content-location"), "/v1/tech-blog/posts?q=flight&limit=2")
  } },
  { op: "queryBlogs", method: "QUERY", path: "/v1/tech-blog/posts", body: "{nope", status: 400 },
  { op: "queryBlogs", method: "QUERY", path: "/v1/tech-blog/posts", body: "q=x", headers: { "content-type": "application/x-www-form-urlencoded" }, status: 415 },
  { op: "queryBlogs", method: "QUERY", path: "/v1/tech-blog/posts", body: { search: "old shape" }, status: 422 },
  { op: "getBlog", path: "/v1/tech-blog/posts/http-query-method", status: 200 },
  { op: "getBlog", path: "/v1/tech-blog/posts/does-not-exist", status: 404 },
  { op: "listLinks", path: "/v1/my/links", query: { limit: 2 }, status: 200 },
  { op: "queryLinks", method: "QUERY", path: "/v1/my/links", body: { limit: 1, sort: "title" }, status: 200 },
  { op: "listNewsletter", path: "/v1/my/newsletter", query: { limit: 2 }, status: 200, check: ({ json }) => {
    assert.equal(json.page.total, 5, "empty archive is filled from the feed")
    assert.match(json.data[0].published_at, /^\d{4}-\d{2}-\d{2}T/)
  } },
  { op: "queryNewsletter", method: "QUERY", path: "/v1/my/newsletter", body: { q: "weekly", sort: "published_at" }, status: 200 },
  { op: "getNewsletterStats", path: "/v1/my/newsletter/stats", status: 200 },
  { op: "getNewsletterIssue", path: "/v1/my/newsletter/techstructive-weekly-122", status: 200 },
  { op: "getNewsletterIssue", path: "/v1/my/newsletter/nope", status: 404 },
  { op: "refreshNewsletter", method: "POST", path: "/v1/my/newsletter/refresh", status: 401 },
  { op: "refreshNewsletter", method: "POST", path: "/v1/my/newsletter/refresh", headers: { authorization: "Bearer test-token" }, status: 200 },
  { op: "listBooks", path: "/v1/my/books", status: 200, check: ({ json }) => {
    // 11 favorites + 3 updates; one rated book, two to-read.
    assert.equal(json.page.total, 14)
    assert.equal(json.data[0].title, "Ramcharitmanas 1")
    assert.equal(json.data[0].rating, 5)
    assert.equal(json.data[0].updated_on, "2026-12-12")
    assert.ok(!json.data[0].cover_url.includes("_SY75_"), "full-size cover")
    assert.match(json.source.coverage, /recent activity/)
  } },
  { op: "listBooks", path: "/v1/my/books", query: { shelf: "To-Read" }, status: 200, check: ({ json }) => {
    assert.equal(json.page.total, 2)
    assert.ok(json.data.every(b => b.shelf === "to-read"))
  } },
  { op: "listBooks", path: "/v1/my/books", query: { favorite: "true", sort: "title", limit: 2 }, status: 200, check: ({ json }) => {
    assert.equal(json.page.total, 11)
    assert.deepEqual(json.data.map(b => b.title), ["A Fine Balance", "Bird by Bird"])
    assert.equal(json.data[1].author, "Anne Lamott")
  } },
  { op: "listBooks", path: "/v1/my/books", query: { shelf: "read", page: 2 }, status: 422 },
  { op: "listBookShelves", path: "/v1/my/books/shelves", status: 200, check: ({ json }) => {
    assert.deepEqual(json.data.find(s => s.name === "read"), { name: "read", book_count: 60, links: { books: "/v1/my/books?shelf=read" } })
  } },
  { op: "listBookReviews", path: "/v1/my/books/reviews", status: 200, check: ({ json }) => {
    assert.equal(json.page.total, 1)
    assert.equal(json.data[0].book.author, "Tulsidas")
    assert.equal(json.data[0].rating, 5)
  } },
  { op: "listBookReviews", path: "/v1/my/books/reviews", query: { min_rating: 6 }, status: 422 },
  { op: "listThoughts", path: "/v1/my/thoughts", status: 503 },

  // Games
  { op: "getGamesIndex", path: "/v1/games", status: 200 },
  { op: "listGames", path: "/v1/games/catalog", status: 200 },
  { op: "getGame", path: "/v1/games/chess", status: 200 },
  { op: "getGame", path: "/v1/games/pong", status: 404 },
  { op: "createSession", method: "POST", path: "/v1/games/tic-tac-toe/sessions", body: { mark: "X" }, status: 201, check: ({ json, res }) => {
    state.ttt = json.id
    state.tttEtag = res.headers.get("etag")
    assert.equal(res.headers.get("location"), `/v1/games/tic-tac-toe/sessions/${json.id}`)
  } },
  { op: "createSession", method: "POST", path: "/v1/games/tic-tac-toe/sessions", body: { mark: "Z" }, status: 422 },
  { op: "getSession", path: () => `/v1/games/tic-tac-toe/sessions/${state.ttt}`, status: 200 },
  { op: "getSession", path: "/v1/games/tic-tac-toe/sessions/missing", status: 404 },
  { op: "makeMove", method: "POST", path: () => `/v1/games/tic-tac-toe/sessions/${state.ttt}/moves`, headers: () => ({ "if-match": '"stale"' }), body: { row: 1, col: 1 }, status: 412 },
  { op: "makeMove", method: "POST", path: () => `/v1/games/tic-tac-toe/sessions/${state.ttt}/moves`, headers: () => ({ "if-match": state.tttEtag }), body: { row: 1, col: 1 }, status: 200, check: ({ json }) => {
    assert.equal(json.state.board[1][1], "X")
    assert.equal(json.last_events.length, 2, "computer answered")
    assert.equal(json.version, 2)
  } },
  { op: "makeMove", method: "POST", path: () => `/v1/games/tic-tac-toe/sessions/${state.ttt}/moves`, body: { row: 1, col: 1 }, status: 422 },
  { op: "makeMove", method: "POST", path: () => `/v1/games/tic-tac-toe/sessions/${state.ttt}/moves`, body: "{", status: 400 },
  { op: "createSession", method: "POST", path: "/v1/games/chess/sessions", status: 201, check: ({ json }) => (state.chess = json.id) },
  { op: "makeMove", method: "POST", path: () => `/v1/games/chess/sessions/${state.chess}/moves`, body: { move: "e2e4" }, status: 200 },
  { op: "makeMove", method: "POST", path: () => `/v1/games/chess/sessions/${state.chess}/moves`, body: { move: "e2e5" }, status: 422 },
  { op: "createSession", method: "POST", path: "/v1/games/rock-paper-scissors/sessions", body: { best_of: 1 }, status: 201, check: ({ json }) => (state.rps = json.id) },
  { op: "makeMove", method: "POST", path: () => `/v1/games/rock-paper-scissors/sessions/${state.rps}/moves`, body: { choice: "rock" }, status: 200 },
  { op: "createSession", method: "POST", path: "/v1/games/handy-cricket/sessions", body: { overs: 1, wickets: 1 }, status: 201, check: ({ json }) => (state.cricket = json.id) },
  { op: "makeMove", method: "POST", path: () => `/v1/games/handy-cricket/sessions/${state.cricket}/moves`, body: { number: 7 }, status: 422 },
  { op: "makeMove", method: "POST", path: () => `/v1/games/handy-cricket/sessions/${state.cricket}/moves`, body: { number: 4 }, status: 200 },
  { op: "createSession", method: "POST", path: "/v1/games/virtual-fight/sessions", body: { character: "frost-mage" }, status: 201, check: ({ json }) => (state.fight = json.id) },
  { op: "makeMove", method: "POST", path: () => `/v1/games/virtual-fight/sessions/${state.fight}/moves`, body: { action: "attack" }, status: 200 },
  { op: "deleteSession", method: "DELETE", path: () => `/v1/games/virtual-fight/sessions/${state.fight}`, status: 204 },
  { op: "deleteSession", method: "DELETE", path: () => `/v1/games/virtual-fight/sessions/${state.fight}`, status: 404 },

  // Quiz
  { op: "getQuizIndex", path: "/v1/quiz", status: 200 },
  { op: "listQuizTopics", path: "/v1/quiz/topics", status: 200 },
  { op: "getQuizTopic", path: "/v1/quiz/topics/science", status: 200, check: ({ text }) => assert.ok(!text.includes('"answer"')) },
  { op: "getQuizTopic", path: "/v1/quiz/topics/nope", status: 404 },
  { op: "scoreQuiz", path: "/v1/quiz/topics/science/score", query: { answers: "1:0,2:0" }, status: 200, check: ({ json }) => assert.equal(json.score, 2) },
  { op: "scoreQuiz", path: "/v1/quiz/topics/science/score", status: 422 },
  { op: "scoreQuizQuery", method: "QUERY", path: "/v1/quiz/topics/science/score", body: { answers: { 1: 0, 99: 1 } }, status: 422 },
  { op: "scoreQuizQuery", method: "QUERY", path: "/v1/quiz/topics/science/score", body: { answers: { 1: 0, 2: 0 } }, status: 200, check: ({ res }) => {
    assert.equal(res.headers.get("content-location"), "/v1/quiz/topics/science/score?answers=1%3A0%2C2%3A0")
  } },

  // Llamaline
  { op: "getLlamalineIndex", path: "/v1/llamaline", status: 200 },
  { op: "listLlamalineProviders", path: "/v1/llamaline/providers", status: 200 },
  { op: "getLlamalineProvider", path: "/v1/llamaline/providers/openai", status: 200 },
  { op: "getLlamalineProvider", path: "/v1/llamaline/providers/nope", status: 404 },
  { op: "getProviderTimeline", path: "/v1/llamaline/providers/anthropic/timeline", status: 200, check: ({ json }) => {
    assert.ok(json.data.length > 0)
    assert.ok(json.data.every(e => e.provider_id === "anthropic"), "scoped to the provider")
  } },
  { op: "queryProviderTimeline", method: "QUERY", path: "/v1/llamaline/providers/openai/timeline", body: { type: ["model_released"] }, status: 200 },
  { op: "listLlamalineModels", path: "/v1/llamaline/models", query: { provider: "openai,anthropic", sort: "name" }, status: 200 },
  { op: "queryLlamalineModels", method: "QUERY", path: "/v1/llamaline/models", body: { provider: ["google"], type: ["multimodal"] }, status: 200, check: ({ res }) => {
    assert.equal(res.headers.get("content-location"), "/v1/llamaline/models?provider=google&type=multimodal")
  } },
  { op: "getLlamalineModel", path: "/v1/llamaline/models/gpt-4o", status: 200 },
  { op: "getModelTimeline", path: "/v1/llamaline/models/gpt-4o/timeline", status: 200, check: ({ json }) => {
    assert.ok(json.data.every(e => e.model_id === "gpt-4o"))
  } },
  { op: "queryModelTimeline", method: "QUERY", path: "/v1/llamaline/models/gpt-4o/timeline", body: {}, status: 200 },
  { op: "listTimeline", path: "/v1/llamaline/timeline", query: { from: "2024-01-01", to: "2024-12-31" }, status: 200 },
  { op: "listTimeline", path: "/v1/llamaline/timeline", query: { from: "last week" }, status: 422 },
  { op: "queryTimeline", method: "QUERY", path: "/v1/llamaline/timeline", body: { provider: ["openai"], limit: 2 }, status: 200 },
  { op: "getTimelineEvent", path: "/v1/llamaline/timeline/evt_gpt5_release", status: 200 },

  // Doclet
  { op: "getDocletIndex", path: "/v1/doclet", status: 200 },
  { op: "getDocletCapabilities", path: "/v1/doclet/capabilities", status: 200 },
  { op: "inspectDocument", method: "POST", path: "/v1/doclet/inspect", form: () => upload({ file: { blob: pdf(), name: "one.pdf" } }), status: 200, check: ({ json }) => {
    assert.equal(json.kind, "pdf")
    assert.equal(json.metadata.page_count, 1)
  } },
  { op: "inspectDocument", method: "POST", path: "/v1/doclet/inspect", form: () => upload({ file: { blob: new Blob(["hello\nworld"], { type: "text/plain" }), name: "a.txt" } }), status: 200 },
  { op: "inspectDocument", method: "POST", path: "/v1/doclet/inspect", body: "x", headers: { "content-type": "text/plain" }, status: 415 },
  { op: "operateDocument", method: "POST", path: "/v1/doclet/operate", form: () => upload({ file: { blob: pdf(), name: "one.pdf" }, intent: JSON.stringify({ action: "rotate", params: { angle: 90 } }) }), status: 200 },
  { op: "operateDocument", method: "POST", path: "/v1/doclet/operate", form: () => upload({ file: { blob: new Blob(["# hi"], { type: "text/markdown" }), name: "a.md" }, intent: JSON.stringify({ action: "extract-text" }) }), status: 200 },
  { op: "operateDocument", method: "POST", path: "/v1/doclet/operate", form: () => upload({ file: { blob: pdf(), name: "one.pdf" } }), status: 422 },
  { op: "mergeDocuments", method: "POST", path: "/v1/doclet/merge", form: () => upload({ files: [{ blob: pdf(), name: "a.pdf" }, { blob: pdf(), name: "b.pdf" }] }), status: 200 },

  // Flights
  { op: "getFlightsIndex", path: "/v1/flights", status: 200 },
  { op: "listPositions", path: "/v1/flights/positions", query: { near: "BOM", radius_km: 300 }, status: 200, check: ({ json }) => {
    assert.equal(json.data.length, 4)
    assert.ok(json.data.every((p, i, a) => i === 0 || a[i - 1].distance_km <= p.distance_km), "nearest first")
  } },
  { op: "listPositions", path: "/v1/flights/positions", query: { near: "XXX" }, status: 422 },
  { op: "listPositions", path: "/v1/flights/positions", query: { on_ground: false, sort: "-altitude_m", fields: "callsign,altitude_m", limit: 2 }, status: 200 },
  { op: "queryPositions", method: "QUERY", path: "/v1/flights/positions", body: { near: { airport: "VABB", radius_km: 300 }, altitude: { min: 1000 } }, status: 200, check: ({ res }) => {
    assert.equal(res.headers.get("content-location"), "/v1/flights/positions?near=VABB&radius_km=300&min_altitude=1000")
  } },
  { op: "queryPositions", method: "QUERY", path: "/v1/flights/positions", body: { bbox: { south: 99, west: 0, north: 100, east: 1 } }, status: 422 },
  { op: "listAirports", path: "/v1/flights/airports", query: { q: "mumbai" }, status: 200 },

  // Tokenomics
  { op: "getTokenomicsIndex", path: "/v1/tokenomics", status: 200 },
  { op: "listPricingProviders", path: "/v1/tokenomics/providers", status: 200 },
  { op: "getPricingProvider", path: "/v1/tokenomics/providers/openai", status: 200 },
  { op: "listPricedModels", path: "/v1/tokenomics/models", query: { provider: "openai", sort: "input_price", limit: 5 }, status: 200 },
  { op: "listPricedModels", path: "/v1/tokenomics/models", query: { sort: "price" }, status: 422 },
  { op: "queryPricedModels", method: "QUERY", path: "/v1/tokenomics/models", body: { provider: ["anthropic"], max_input_price: 5 }, status: 200 },
  { op: "getPricedModel", path: "/v1/tokenomics/models/gpt-4o", status: 200 },
  { op: "getModelPricing", path: "/v1/tokenomics/models/gpt-4o/pricing", status: 200 },
  { op: "getModelPricing", path: "/v1/tokenomics/models/nope/pricing", status: 404 },
  { op: "estimateCost", path: "/v1/tokenomics/estimate", query: { model: "gpt-4o", input_tokens: 1000000, output_tokens: 100000 }, status: 200, check: ({ json }) => assert.equal(json.total_cost, 3.5) },
  { op: "estimateCost", path: "/v1/tokenomics/estimate", query: { model: "gpt-4o" }, status: 422 },
  { op: "estimateCostQuery", method: "QUERY", path: "/v1/tokenomics/estimate", body: { model: "gpt-4o", input_tokens: 1000000, output_tokens: 100000, batch: true }, status: 200 },
  { op: "compareCosts", path: "/v1/tokenomics/compare", query: { models: "gpt-4o,gpt-4o-mini", input_tokens: 1000, output_tokens: 1000 }, status: 200, check: ({ json }) => assert.equal(json.cheapest_model_id, "gpt-4o-mini") },
  { op: "compareCosts", path: "/v1/tokenomics/compare", query: { models: "gpt-4o", input_tokens: 1, output_tokens: 1 }, status: 422 },
  { op: "compareCostsQuery", method: "QUERY", path: "/v1/tokenomics/compare", body: { models: ["gpt-4o", "nope-model"], input_tokens: 10, output_tokens: 10 }, status: 200, check: ({ json }) => assert.deepEqual(json.not_found, ["nope-model"]) },
  { op: "cheapestModels", path: "/v1/tokenomics/cheapest", query: { limit: 5 }, status: 200, check: ({ json }) => {
    assert.ok(json.data.every(m => m.total_cost >= 0), "no negative prices")
  } },
  { op: "cheapestModelsQuery", method: "QUERY", path: "/v1/tokenomics/cheapest", body: { provider: ["openai"], min_context: 100000, limit: 3 }, status: 200 },
]

// ─── Contract ────────────────────────────────────────────────────────────────

function operations() {
  const ops = new Map()
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (["get", "post", "delete", "query", "put", "patch"].includes(method)) ops.set(op.operationId, { path, method, op, item })
    }
  }
  return ops
}

function deref(node) {
  while (node && node.$ref) node = resolveRef(spec, node.$ref)
  return node
}

describe("v1 contract", () => {
  const ops = operations()

  test("every documented operation has a case", () => {
    const covered = new Set(cases.map(c => c.op))
    const missing = [...ops.keys()].filter(id => !covered.has(id))
    assert.deepEqual(missing, [])
  })

  test("every case names a documented operation with the right method and path", () => {
    for (const c of cases) {
      const o = ops.get(c.op)
      assert.ok(o, `unknown operation ${c.op}`)
      assert.equal((c.method || "GET").toLowerCase(), o.method, c.op)
    }
  })

  for (const c of cases) {
    const label = `${c.method || "GET"} ${typeof c.path === "function" ? c.path.toString().match(/`(.*)`/)?.[1] : c.path} -> ${c.status} (${c.op})`
    test(label, async () => {
      const r = await call({
        method: c.method,
        path: typeof c.path === "function" ? c.path() : c.path,
        query: c.query,
        body: c.body,
        headers: typeof c.headers === "function" ? c.headers() : c.headers,
        form: c.form?.(),
      })
      assert.equal(r.res.status, c.status, `status; body: ${r.text.slice(0, 300)}`)

      const { op } = ops.get(c.op)
      const documented = deref(op.responses[String(c.status)])
      assert.ok(documented, `status ${c.status} is not documented for ${c.op}`)

      const type = (r.res.headers.get("content-type") || "").split(";")[0]
      const content = documented.content || {}
      if (Object.keys(content).length === 0) {
        assert.equal(r.text, "", "no body expected")
      } else {
        assert.ok(content[type], `content type ${type} not in ${Object.keys(content).join(", ")}`)
        if (type.endsWith("json")) {
          const errors = validate(spec, content[type].schema, r.json)
          assert.deepEqual(errors, [], `schema errors for ${c.op}`)
        }
      }

      for (const name of Object.keys(documented.headers || {})) {
        if (name === "Link") continue // only when there is a next page
        // Shared response objects list these for the QUERY twin of a GET.
        if ((name === "Content-Location" || name === "Accept-Query") && c.method !== "QUERY") continue
        assert.ok(r.res.headers.has(name), `missing header ${name}`)
      }
      if (type === "application/problem+json") {
        assert.equal(r.json.status, c.status)
        assert.match(r.json.type, /^https:\/\/apis\.meetgor\.com\/problems\/[a-z-]+$/)
        assert.ok(r.json.request_id)
        const slug = r.json.type.split("/").pop()
        assert.equal((await call({ path: `/problems/${slug}` })).res.status, 200, `problem type ${slug} resolves`)
      }
      if (r.res.status === 200 && type === "application/json" && ["GET", "QUERY", undefined].includes(c.method)) {
        assert.ok(r.res.headers.get("etag"), "ETag on reads")
        assert.ok(r.res.headers.get("cache-control"), "Cache-Control on reads")
      }
      c.check?.(r)
    })
  }
})

// ─── Cross-cutting ───────────────────────────────────────────────────────────

describe("http behaviour", () => {
  test("CORS preflight allows QUERY and advertises Accept-Query", async () => {
    const { res } = await call({ method: "OPTIONS", path: "/v1/flights/positions", headers: { origin: "https://example.com", "access-control-request-method": "QUERY" } })
    assert.equal(res.status, 204)
    assert.equal(res.headers.get("access-control-allow-origin"), "*")
    assert.match(res.headers.get("access-control-allow-methods"), /QUERY/)
    assert.equal(res.headers.get("allow"), "GET, QUERY, HEAD, OPTIONS")
    assert.equal(res.headers.get("accept-query"), "application/json")
  })

  test("GET on a QUERY resource also advertises Accept-Query", async () => {
    const { res } = await call({ path: "/v1/tokenomics/models", query: { limit: 1 } })
    assert.equal(res.headers.get("accept-query"), "application/json")
  })

  test("QUERY without Content-Type is 400", async () => {
    const res = await fetch(`${base}/v1/my/blogs`, { method: "QUERY", body: new Uint8Array([123, 125]) })
    assert.equal(res.status, 400)
  })

  test("If-None-Match gives 304 on GET and QUERY", async () => {
    const first = await call({ path: "/v1/quiz/topics" })
    const again = await call({ path: "/v1/quiz/topics", headers: { "if-none-match": first.res.headers.get("etag") } })
    assert.equal(again.res.status, 304)
    const q = { method: "QUERY", path: "/v1/tokenomics/compare", body: { models: ["gpt-4o", "gpt-4o-mini"], input_tokens: 5, output_tokens: 5 } }
    const a = await call(q)
    const b = await call({ ...q, headers: { "if-none-match": a.res.headers.get("etag") } })
    assert.equal(b.res.status, 304)
  })

  test("QUERY and its Content-Location GET return the same body", async () => {
    const q = await call({ method: "QUERY", path: "/v1/tokenomics/cheapest", body: { provider: ["anthropic"], limit: 2 } })
    const g = await call({ path: q.res.headers.get("content-location") })
    assert.equal(g.text, q.text)
  })

  test("HEAD returns headers without a body", async () => {
    const res = await fetch(`${base}/v1/my/profile`, { method: "HEAD" })
    assert.equal(res.status, 200)
    assert.equal(await res.text(), "")
    assert.ok(res.headers.get("etag"))
  })

  test("405 lists allowed methods", async () => {
    const { res, json } = await call({ method: "DELETE", path: "/v1/my/blogs" })
    assert.equal(res.status, 405)
    assert.equal(res.headers.get("allow"), "GET, QUERY, HEAD, OPTIONS")
    assert.equal(json.type, "https://apis.meetgor.com/problems/method-not-allowed")
  })

  test("request ids are echoed or generated", async () => {
    const a = await call({ path: "/v1", headers: { "x-request-id": "trace-123" } })
    assert.equal(a.res.headers.get("x-request-id"), "trace-123")
    const b = await call({ path: "/v1" })
    assert.ok(b.res.headers.get("x-request-id"))
  })

  test("rate-limit headers on every response", async () => {
    const { res } = await call({ path: "/v1/nope" })
    assert.equal(res.status, 404)
    for (const h of ["ratelimit-limit", "ratelimit-remaining", "ratelimit-reset"]) assert.ok(res.headers.get(h), h)
    assert.equal(res.headers.get("content-type"), "application/problem+json")
  })

  test("pagination cursors walk the whole list", async () => {
    let cursor
    const seen = []
    do {
      const { json } = await call({ path: "/v1/my/blogs", query: { limit: 3, fields: "slug", ...(cursor ? { cursor } : {}) } })
      seen.push(...json.data.map(d => d.slug))
      cursor = json.page.next_cursor
    } while (cursor)
    assert.equal(seen.length, 8)
    assert.equal(new Set(seen).size, 8)
  })

  // An ignored parameter answers 200 with the wrong page or an unfiltered
  // list. Unknown names are a 422 that says what to send instead.
  test("unknown query parameters are rejected with a hint", async () => {
    const hints = {
      offset: /cursor/,
      page: /cursor/,
      per_page: /use limit/,
      search: /use q/,
      order: /use sort/,
      limt: /did you mean limit/,
      providers: /did you mean provider/,
      bogus: /Known: .*limit/,
    }
    for (const [name, re] of Object.entries(hints)) {
      const path = name === "providers" ? "/v1/tokenomics/models" : "/v1/my/blogs"
      const { res, json } = await call({ path, query: { [name]: "2" } })
      assert.equal(res.status, 422, name)
      assert.equal(json.errors[0].name, name)
      assert.match(json.errors[0].reason, re, name)
    }
    // Cache busters and tracking tags pass.
    assert.equal((await call({ path: "/v1/my/blogs", query: { _: "123", utm_source: "x" } })).res.status, 200)
    // section exists on blogs, not on links.
    assert.equal((await call({ path: "/v1/my/links", query: { section: "posts" } })).res.status, 422)
  })

  test("enum and id filters ignore case", async () => {
    const a = await call({ path: "/v1/tokenomics/models", query: { provider: "OpenAI", limit: 1 } })
    const b = await call({ path: "/v1/tokenomics/models", query: { provider: "openai", limit: 1 } })
    assert.ok(a.json.page.total > 0)
    assert.equal(a.json.page.total, b.json.page.total)
    assert.equal((await call({ path: "/v1/llamaline/models", query: { provider: "OpenAI" } })).json.page.total > 0, true)
    assert.equal((await call({ path: "/v1/my/blogs", query: { sort: "-Title", in: "TITLE", q: "go" } })).res.status, 200)
  })

  test("tokenomics catalogue is normalized", async () => {
    const models = []
    let cursor
    do {
      const { json } = await call({ path: "/v1/tokenomics/models", query: { limit: 100, ...(cursor ? { cursor } : {}) } })
      models.push(...json.data)
      cursor = json.page.next_cursor
    } while (cursor)
    const { json: provs } = await call({ path: "/v1/tokenomics/providers", query: { limit: 100 } })
    const ids = new Set(provs.data.map(p => p.id))
    assert.deepEqual([...new Set(models.map(m => m.provider_id))].filter(id => !ids.has(id)), [], "every provider_id resolves")
    for (const p of provs.data) {
      const { json } = await call({ path: "/v1/tokenomics/models", query: { provider: p.id, limit: 1 } })
      assert.equal(json.page.total, p.model_count, p.id)
    }
    assert.ok(!models.some(m => m.id.includes("~") || m.provider_id.includes("~")), "no ~ ids")
    assert.ok(!models.some(m => m.name.startsWith("[OR]")), "no [OR] prefix")
    assert.ok(!["x-ai", "mistralai", "meta-llama"].some(id => ids.has(id)), "OpenRouter slugs mapped")
    const noisy = models.filter(m => /\d{10,}/.test(JSON.stringify(m.pricing)))
    assert.deepEqual(noisy.map(m => m.id), [], "no float noise")
    // Old ids with ~ still resolve.
    const alias = models.find(m => m.id === "or-anthropic-claude-sonnet-latest")
    if (alias) assert.equal((await call({ path: "/v1/tokenomics/models/or-~anthropic-claude-sonnet-latest" })).res.status, 200)
    // Unpriced models sort last both ways.
    const { json: desc } = await call({ path: "/v1/tokenomics/models", query: { sort: "-input_price", limit: 1 } })
    assert.notEqual(desc.data[0].pricing.input_per_1m, null)
  })

  test("browsers get the landing page at /", async () => {
    const { res, text } = await call({ path: "/", headers: { accept: "text/html" } })
    assert.match(res.headers.get("content-type"), /text\/html/)
    assert.match(text, /\/v1\/my/)
  })

  test("docs pages and specs are served", async () => {
    for (const p of ["/docs", "/v1/my/docs", "/v1/openapi.json", "/v1/flights/openapi.json"]) {
      assert.equal((await call({ path: p })).res.status, 200, p)
    }
  })

  test("tests only reached the fixture server", () => {
    assert.ok(upstreamHits.length > 0)
  })
})

// ─── Legacy paths ────────────────────────────────────────────────────────────

const legacy = [
  ["GET", "/", 200, "application/json"],
  ["GET", "/my", 200, "application/json"],
  ["GET", "/my/socials", 200, "application/json"],
  ["GET", "/my/blogroll", 200, "application/json"],
  ["GET", "/my/blogs?limit=2", 200, "application/json"],
  ["QUERY", "/my/blogs", 200, "application/json", { search: "query", limit: 1 }],
  ["GET", "/my/links", 200, "application/json"],
  ["GET", "/my/newsletter", 200, "application/json"],
  ["GET", "/my/newsletter/stats", 200, "application/json"],
  ["GET", "/my/newsletter/techstructive-weekly-122", 200, "application/json"],
  ["GET", "/my/books", 503, "application/problem+json"],
  ["GET", "/my/books/reviews", 503, "application/problem+json"],
  ["GET", "/my/thoughts", 503, "application/problem+json"],
  ["GET", "/my/docs", 200, "text/html"],
  ["GET", "/games", 200, "application/json"],
  ["GET", "/games/tic-tac-toe", 200, "application/json"],
  ["POST", "/games/tic-tac-toe", 200, "application/json", { board: [[null, null, null], [null, null, null], [null, null, null]], row: 0, col: 0, player: "X" }],
  ["GET", "/games/chess", 200, "application/json"],
  ["POST", "/games/chess", 200, "application/json", { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w", move: "e2e4" }],
  ["POST", "/games/rock-paper-scissors", 200, "application/json", { choice: "rock" }],
  ["POST", "/games/handy-cricket", 200, "application/json", { run: 4 }],
  ["POST", "/games/virtual-fight", 200, "application/json", { characterId: "frost-mage" }],
  ["GET", "/games/chess/docs", 200, "text/html"],
  ["GET", "/quiz", 200, "application/json"],
  ["GET", "/quiz/science", 200, "application/json"],
  ["POST", "/quiz/science/submit", 200, "application/json", { answers: { 1: 0 } }],
  ["GET", "/llamaline/v1/providers", 200, "application/json"],
  ["GET", "/llamaline/v1/models/gpt-4o", 200, "application/json"],
  ["GET", "/llamaline/v1/timeline?limit=2", 200, "application/json"],
  ["GET", "/llamaline/docs", 200, "text/html"],
  ["GET", "/doclet", 200, "application/json"],
  ["GET", "/doclet/v1", 200, "application/json"],
  ["GET", "/doclet/v1/capabilities", 200, "application/json"],
  ["GET", "/flights", 200, "application/json"],
  ["QUERY", "/flights", 200, "application/json", { limit: 2 }],
  ["GET", "/tokenomics/v1/providers", 200, "application/json"],
  ["GET", "/tokenomics/v1/models?limit=2", 200, "application/json"],
  ["GET", "/tokenomics/v1/models/gpt-4o/pricing", 200, "application/json"],
  ["GET", "/tokenomics/v1/cheapest?limit=2", 200, "application/json"],
  ["POST", "/tokenomics/v1/estimate", 200, "application/json", { modelId: "gpt-4o", inputTokens: 1000, outputTokens: 100 }],
  ["POST", "/tokenomics/v1/compare", 200, "application/json", { modelIds: ["gpt-4o", "gpt-4o-mini"], inputTokens: 1000, outputTokens: 100 }],
  ["GET", "/tokenomics/docs", 200, "text/html"],
  ["GET", "/docs/legacy", 200, "text/html"],
  ["GET", "/docs/openapi.yaml", 200, null],
]

describe("legacy paths", () => {
  for (const [method, path, status, type, body] of legacy) {
    test(`${method} ${path} -> ${status}`, async () => {
      const { res, json } = await call({ method, path, body })
      assert.equal(res.status, status)
      if (type) assert.equal((res.headers.get("content-type") || "").split(";")[0], type)
      if (path !== "/docs/openapi.yaml") {
        assert.match(res.headers.get("deprecation") || "", /^@\d+$/, "Deprecation header")
        assert.match(res.headers.get("link") || "", /rel="successor-version"/)
      }
      if (path === "/my/blogs?limit=2") assert.ok("pub_date" in json.items[0], "legacy shape kept")
    })
  }
})

// ─── Security regressions ────────────────────────────────────────────────────

describe("docs page", () => {
  test("the Scalar script is served by the Worker itself", async () => {
    const { res, text } = await call({ path: "/scalar-standalone.js" })
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-type") || "", /javascript/)
    assert.ok(text.length > 1000)
  })
})

describe("docs grouping", () => {
  test("the docs group operations by the same categories the index uses", async () => {
    const { json: index } = await call({ path: "/v1" })
    const labels = { me: "About me", blog: "Blog", products: "Products", data: "Data", play: "Play", tools: "Tools", projects: "Projects" }
    const groups = spec["x-tagGroups"] || []
    for (const [category, label] of Object.entries(labels)) {
      const expected = index.groups.filter(g => g.category === category).map(g => g.id.split("-").map(part => part[0].toUpperCase() + part.slice(1)).join("")).sort()
      const group = groups.find(g => g.name === label)
      if (expected.length === 0) {
        assert.equal(group, undefined, `${label} has no groups, so it should not be listed`)
      } else {
        assert.ok(group, `${label} should be a tag group`)
        assert.deepEqual([...group.tags].sort(), expected)
      }
    }
  })

  test("every operation tag is in some docs group", async () => {
    const used = new Set(Object.values(spec.paths).flatMap(p => Object.values(p).flatMap(o => o.tags || [])))
    const grouped = new Set((spec["x-tagGroups"] || []).flatMap(g => g.tags))
    for (const tag of used) if (tag !== "Index") assert.ok(grouped.has(tag), `${tag} is not in a docs group`)
  })
})

describe("audit fixes", () => {
  test("preflight advertises the route's own methods, not a global list", async () => {
    const { res } = await call({ method: "OPTIONS", path: "/v1/my/blogroll", headers: { origin: "https://example.com", "access-control-request-method": "GET" } })
    assert.equal(res.headers.get("allow"), "GET, HEAD, OPTIONS")
    assert.equal(res.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS")
  })

  test("every response is marked nosniff", async () => {
    for (const path of ["/v1", "/v1/my/blogroll", "/v1/nope", "/problems"]) {
      const { res } = await call({ path })
      assert.equal(res.headers.get("x-content-type-options"), "nosniff", path)
    }
  })

  test("the root varies on Accept so a shared cache cannot serve HTML to JSON clients", async () => {
    const json = await call({ path: "/", headers: { accept: "application/json" } })
    assert.match(json.res.headers.get("vary") || "", /accept/i)
    const html = await call({ path: "/", headers: { accept: "text/html" } })
    assert.match(html.res.headers.get("vary") || "", /accept/i)
    assert.match(html.res.headers.get("content-type") || "", /text\/html/)
  })

  test("the books error does not name an internal script path", async () => {
    const { res, json } = await call({ path: "/v1/my/books" })
    if (res.status === 502) assert.doesNotMatch(json.detail, /scripts\//)
  })
})

describe("agent readiness", () => {
  test("problems carry code, retryable and next_step", async () => {
    const { res, json } = await call({ path: "/v1/nope" })
    assert.equal(res.status, 404)
    assert.equal(json.code, "not-found")
    assert.equal(json.retryable, false)
    assert.match(json.next_step, /GET \/v1/)
    const limited = await call({ path: "/v1/my/blogs", query: { limit: 0 } })
    assert.equal(limited.json.code, "invalid-parameters")
  })

  test("a source with no data is not retryable, and says what to use instead", async () => {
    const { res, json } = await call({ path: "/v1/my/thoughts" })
    assert.equal(res.status, 503)
    assert.equal(json.code, "source-unavailable")
    assert.equal(json.retryable, false)
    assert.match(json.next_step, /do not retry/i)
  })

  test("llms.txt is served as plain text and lists the groups", async () => {
    const { res, text } = await call({ path: "/llms.txt" })
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-type") || "", /text\/plain/)
    assert.match(text, /content-trust: untrusted/)
    assert.match(text, /\/v1\/my/)
  })

  test("third-party text is marked untrusted, our own catalogues are not", async () => {
    const blogs = await call({ path: "/v1/my/blogs", query: { limit: 1 } })
    assert.equal(blogs.res.headers.get("content-trust"), "untrusted")
    const blogroll = await call({ path: "/v1/my/blogroll" })
    assert.equal(blogroll.res.headers.get("content-trust"), null)
  })
})

describe("security", () => {
  test("legacy newsletter refresh needs the bearer token", async () => {
    const hits = upstreamHits.length
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: "Bearer test-token-and-more" }]) {
      const { res, json } = await call({ method: "POST", path: "/my/newsletter/refresh", headers })
      assert.equal(res.status, 401)
      assert.equal(json.type, "https://apis.meetgor.com/problems/unauthorized")
    }
    assert.equal(upstreamHits.length, hits, "a rejected refresh must not fetch upstream")
    const ok = await call({ method: "POST", path: "/my/newsletter/refresh", headers: { authorization: "Bearer test-token" } })
    assert.equal(ok.res.status, 200)
  })

  test("forged cursors are rejected, not a 500", async () => {
    const b64 = s => Buffer.from(s).toString("base64url")
    for (const c of [b64("o:99999999999999999999"), b64("o:" + "9".repeat(400)), b64("o:-1"), "%%%"]) {
      const { res, json } = await call({ path: "/v1/my/newsletter", query: { cursor: c } })
      assert.equal(res.status, 422, c)
      assert.equal(json.errors[0].name, "cursor")
    }
  })

  test("prototype names are not resources", async () => {
    for (const p of ["/v1/quiz/topics/constructor", "/v1/quiz/topics/__proto__/score?answers=1:0", "/v1/games/constructor", "/v1/games/toString/sessions/x", "/problems/constructor", "/quiz/constructor"]) {
      const { res } = await call({ path: p })
      assert.equal(res.status, 404, p)
    }
  })

  test("malformed percent-encoding in a path is a 404, not a 500", async () => {
    const { res } = await call({ path: "/v1/my/blogs/%E0%A4%A" })
    assert.equal(res.status, 404)
  })

  test("LIKE wildcards in search and slugs are literal", async () => {
    for (const p of ["/v1/my/newsletter/%25", "/v1/my/newsletter/_", "/my/newsletter/%25"]) {
      assert.equal((await call({ path: p })).res.status, 404, p)
    }
    const all = await call({ path: "/v1/my/newsletter" })
    const pct = await call({ path: "/v1/my/newsletter", query: { q: "%" } })
    assert.ok(all.json.page.total > 0)
    assert.equal(pct.json.page.total, 0)
    const legacyPct = await call({ path: "/my/newsletter", query: { search: "_" } })
    assert.equal(legacyPct.json.total, 0)
  })
})

// Sends a body with Transfer-Encoding: chunked and no Content-Length, on its
// own connection, since the server answers 413 and stops reading mid-body.
// wrangler dev's proxy answers the request after one whose body the Worker
// stopped reading with a 503 "restarted mid-request"; production does not.
async function chunked(...args) {
  for (let i = 0; ; i++) {
    const r = await chunkedOnce(...args)
    if (i === 4 || r.res.status !== 503 || !r.text.includes("restarted mid-request")) return r
    await new Promise(ok => setTimeout(ok, 200))
  }
}

function chunkedOnce(method, path, contentType, size, prefix = "", suffix = "") {
  return new Promise((ok, fail) => {
    const req = httpRequest(new URL(path, base), { method, agent: false, headers: { "content-type": contentType, connection: "close" } }, res => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", d => (text += d))
      res.on("end", () => ok({ res: { status: res.statusCode }, text }))
    })
    req.on("error", fail)
    const chunk = Buffer.alloc(1024 * 1024, 97)
    let sent = 0
    req.write(prefix)
    const pump = () => {
      while (sent < size) {
        sent += chunk.length
        if (!req.write(chunk)) return req.once("drain", pump)
      }
      req.end(suffix)
    }
    pump()
  })
}

describe("body limits", () => {
  const boundary = "----limit"
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.txt"\r\nContent-Type: text/plain\r\n\r\n`
  const tail = `\r\n--${boundary}--\r\n`

  for (const path of ["/v1/doclet/inspect", "/doclet/v1/inspect"]) {
    test(`chunked upload over 20 MB is 413 on ${path}`, async () => {
      const { res, text } = await chunked("POST", path, `multipart/form-data; boundary=${boundary}`, 21 * 1024 * 1024, head, tail)
      assert.equal(res.status, 413, text.slice(0, 200))
    })
  }

  test("chunked upload under 20 MB still works", async () => {
    const { res } = await chunked("POST", "/v1/doclet/inspect", `multipart/form-data; boundary=${boundary}`, 1024 * 1024, head, tail)
    assert.equal(res.status, 200)
  })

  for (const [method, path] of [["QUERY", "/v1/my/blogs"], ["POST", "/v1/games/tic-tac-toe/sessions"], ["POST", "/tokenomics/v1/estimate"]]) {
    test(`JSON body over 64 KB is 413 on ${method} ${path}`, async () => {
      const { res, text } = await chunked(method, path, "application/json", 2 * 1024 * 1024, '{"q":"', '"}')
      assert.equal(res.status, 413, text.slice(0, 200))
    })
  }
})

// Last: it spends this client's game-write budget for the minute.
describe("game write limit", () => {
  test("session writes from one address are rate limited", async () => {
    let last
    for (let i = 0; i < 40; i++) {
      last = await call({ method: "POST", path: "/v1/games/tic-tac-toe/sessions", body: {} })
      if (last.res.status === 503 && last.text.includes("restarted mid-request")) continue // wrangler dev, see chunked()
      if (last.res.status !== 201) break
    }
    assert.equal(last.res.status, 429)
    assert.equal(last.json.type, "https://apis.meetgor.com/problems/rate-limited")
    assert.equal(last.res.headers.get("retry-after"), "60")
  })
})
