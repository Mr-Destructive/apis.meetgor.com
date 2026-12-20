import { type Env, upstreams } from "./lib/env"
import { problemResponse, readBytes } from "./lib/http"
import { markDeprecated, serve } from "./lib/middleware"
import { renderLanding } from "./landing"
import { llmsText } from "./llms"
import { SCALAR_JS } from "./lib/scalar"
import { handleLegacy, legacySuccessor } from "./legacy"
import { refreshNewsletter } from "./sources/newsletter"
import { GROUPS, buildRouter } from "./v1"
import { purgeExpiredSessions } from "./v1/games"

const router = buildRouter()

function landing(): Response {
  const apis = GROUPS.map(g => ({
    name: g.name,
    description: g.description,
    path: `/v1/${g.id}`,
    docs: `/v1/${g.id}/docs`,
    endpoints: g.resources.map(r => ({ methods: r.methods, href: r.href })),
  }))
  return new Response(renderLanding(apis), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600", vary: "Accept" },
  })
}

// Legacy handlers call request.json() directly. Buffer their bodies through
// the same cap as v1 JSON bodies first; doclet applies its own upload cap.
async function boundLegacyBody(request: Request, pathname: string): Promise<Request> {
  if (!request.body || request.method === "GET" || request.method === "HEAD" || pathname.startsWith("/doclet")) return request
  const body = await readBytes(request)
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  headers.delete("transfer-encoding")
  return new Request(request.url, { method: request.method, headers, body })
}

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(refreshNewsletter(env.DB, upstreams(env).newsletterRss).then(() => undefined))
    ctx.waitUntil(purgeExpiredSessions(env.DB))
  },

  async fetch(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    return serve(request, env, exec, async ctx => {
      const { pathname } = ctx.url

      if (pathname === "/scalar-standalone.js") {
        return new Response(SCALAR_JS, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } })
      }

      if (pathname === "/llms.txt") {
        return new Response(llmsText(), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } })
      }

      // Browsers get the landing page; clients get the legacy JSON index.
      if (pathname === "/" && (request.headers.get("accept") || "").includes("text/html")) return landing()

      const v1 = await router.handle(ctx)
      if (v1) return v1

      const legacy = await handleLegacy(await boundLegacyBody(request, pathname), env)
      if (legacy) return markDeprecated(legacy, legacySuccessor(pathname))

      // Static assets (Scalar bundle, legacy specs).
      const asset = await env.ASSETS.fetch(request)
      if (asset.status !== 404) return asset

      return problemResponse(404, "not-found", `Nothing at ${pathname}. Start at /v1.`)
    })
  },
}
