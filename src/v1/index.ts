import { HttpError, Router, json, notFound, type Ctx } from "../lib/http"
import { PROBLEM_TYPES, problemUri } from "../lib/problems"
import { scalarHtml } from "../openapi/docs"
import { CATEGORIES, type GroupInfo } from "./common"
import { docletGroup, mountDoclet } from "./doclet"
import { flightsGroup, mountFlights } from "./flights"
import { gamesGroup, mountGames } from "./games"
import { llamalineGroup, mountLlamaline } from "./llamaline"
import { mountMy, myGroup } from "./my"
import { mountProjects, projectsGroup } from "./projects"
import { dailyTokenGroup, mountDailyToken } from "./daily-token"
import { mythsBlogGroup, mountMythsBlog } from "./myths-blog"
import { techBlogGroup, mountTechBlog } from "./tech-blog"
import { jsonPatchGroup, mountJsonPatch } from "./json-patch"
import { mountQuiz, quizGroup } from "./quiz"
import { mountTokenomics, tokenomicsGroup } from "./tokenomics"

export const GROUPS: GroupInfo[] = [myGroup, gamesGroup, quizGroup, llamalineGroup, docletGroup, flightsGroup, tokenomicsGroup, projectsGroup, dailyTokenGroup, mythsBlogGroup, techBlogGroup, jsonPatchGroup]

function index(ctx: Ctx): Response {
  const want = ctx.url.searchParams.get("category")
  if (want !== null && !Object.hasOwn(CATEGORIES, want)) {
    throw new HttpError(422, "invalid-parameters", `category must be one of: ${Object.keys(CATEGORIES).join(", ")}.`, { errors: [{ name: "category", reason: "unknown category" }] })
  }
  const groups = GROUPS.filter(g => want === null || g.category === want)
  return json(
    {
      name: "apis.meetgor.com",
      version: "1",
      description: "Small public APIs by Meet Gor. No keys. JSON with snake_case fields, ISO 8601 dates, cursor pagination and RFC 9457 errors.",
      categories: Object.entries(CATEGORIES).map(([id, description]) => ({ id, description, groups: GROUPS.filter(g => g.category === id).map(g => g.id) })),
      groups: groups.map(g => ({
        id: g.id,
        name: g.name,
        category: g.category,
        description: g.description,
        href: `/v1/${g.id}`,
        docs: `/v1/${g.id}/docs`,
        openapi: `/v1/${g.id}/openapi.json`,
      })),
      links: { self: "/v1", docs: "/docs", openapi: "/v1/openapi.json", problems: "/problems", legacy: "/" },
    },
    { cache: "static" },
  )
}

function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" } })
}

async function asset(ctx: Ctx, path: string): Promise<Response> {
  const res = await ctx.env.ASSETS.fetch(new Request(new URL(path, ctx.url)))
  if (res.status === 404) throw notFound("Spec not built. Run npm run build:specs.")
  const out = new Response(res.body, res)
  out.headers.set("cache-control", "public, max-age=300")
  return out
}

function groupOr404(id: string): GroupInfo {
  const g = GROUPS.find(x => x.id === id)
  if (!g) throw notFound(`No API group ${id}.`)
  return g
}

export function buildRouter(): Router {
  const r = new Router()
  r.get("/v1", index)
  r.get("/docs", () => html(scalarHtml("apis.meetgor.com", "/v1/openapi.json")))
  r.get("/v1/docs", () => html(scalarHtml("apis.meetgor.com", "/v1/openapi.json")))
  r.get("/v1/openapi.json", ctx => asset(ctx, "/v1/openapi.json"))
  r.get("/v1/:group/docs", ctx => {
    const g = groupOr404(ctx.params.group)
    return html(scalarHtml(`${g.name} API`, `/v1/${g.id}/openapi.json`))
  })
  r.get("/v1/:group/openapi.json", ctx => asset(ctx, `/v1/${groupOr404(ctx.params.group).id}/openapi.json`))

  r.get("/problems", () =>
    json({ data: Object.values(PROBLEM_TYPES).map(p => ({ type: problemUri(p.slug), ...p })) }, { cache: "static" }),
  )
  r.get("/problems/:slug", ctx => {
    const p = Object.hasOwn(PROBLEM_TYPES, ctx.params.slug) ? PROBLEM_TYPES[ctx.params.slug] : undefined
    if (!p) throw notFound(`No problem type ${ctx.params.slug}.`)
    return json({ type: problemUri(p.slug), ...p }, { cache: "static" })
  })

  mountMy(r)
  mountGames(r)
  mountQuiz(r)
  mountLlamaline(r)
  mountDoclet(r)
  mountFlights(r)
  mountTokenomics(r)
  mountProjects(r)
  mountDailyToken(r)
  mountMythsBlog(r)
  mountTechBlog(r)
  mountJsonPatch(r)
  return r
}
