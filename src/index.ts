import { type Env, upstreams } from "./lib/env"
import { problemResponse } from "./lib/http"
import { serve } from "./lib/middleware"
import { renderLanding } from "./landing"
import { apis, handleLegacy } from "./legacy"
import { refreshNewsletter } from "./sources/newsletter"

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(refreshNewsletter(env.DB, upstreams(env).newsletterRss).then(() => undefined))
  },

  async fetch(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    return serve(request, env, exec, async ctx => {
      const { pathname } = ctx.url
      if (pathname === "/" && (request.headers.get("accept") || "").includes("text/html")) {
        return new Response(renderLanding(apis), { headers: { "content-type": "text/html; charset=utf-8" } })
      }
      const legacy = await handleLegacy(request, env)
      if (legacy) return legacy
      const asset = await env.ASSETS.fetch(request)
      if (asset.status !== 404) return asset
      return problemResponse(404, "not-found", `Nothing at ${pathname}.`)
    })
  },
}
