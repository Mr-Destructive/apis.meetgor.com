// Starts a fixture server for the upstream feeds and a `wrangler dev` pointed
// at it, with a throwaway local D1. Nothing here reaches the internet.
import { spawn, execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { readFileSync, rmSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const FIXTURES = resolve(ROOT, "test/fixtures")
const STATE = resolve(ROOT, ".wrangler/test-state")
const WRANGLER = resolve(ROOT, "node_modules/.bin/wrangler")

const TYPES = { ".xml": "application/rss+xml", ".json": "application/json", ".html": "text/html; charset=utf-8" }

export const upstreamHits = []

function startFixtures() {
  const server = createServer((req, res) => {
    upstreamHits.push(req.url)
    const name = req.url.split("?")[0].replace(/^\//, "")
    if (name === "missing.xml") {
      res.writeHead(404).end("gone")
      return
    }
    try {
      const body = readFileSync(resolve(FIXTURES, name))
      res.writeHead(200, { "content-type": TYPES[name.slice(name.lastIndexOf("."))] || "text/plain" }).end(body)
    } catch {
      res.writeHead(404).end("no fixture")
    }
  })
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)))
}

async function waitFor(url, ms) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    try {
      const res = await fetch(url)
      if (res.status < 500) return
    } catch {
      // not up yet
    }
    await new Promise(r => setTimeout(r, 300))
  }
  throw new Error(`wrangler dev did not answer at ${url}`)
}

export async function start({ port = 8799 } = {}) {
  const fixtures = await startFixtures()
  const up = `http://127.0.0.1:${fixtures.address().port}`

  rmSync(STATE, { recursive: true, force: true })
  execFileSync(WRANGLER, ["d1", "execute", "apis-meetgor-db", "--local", "--persist-to", STATE, "--file", "schema.sql"], {
    cwd: ROOT,
    stdio: "ignore",
  })

  const vars = {
    BLOG_RSS_URL: `${up}/blog.xml`,
    LINKS_RSS_URL: `${up}/links.xml`,
    NEWSLETTER_RSS_URL: `${up}/newsletter.xml`,
    FLIGHTS_DATA_URL: `${up}/flights.json`,
    DAILY_TOKEN_URL: `${up}/daily`,
    ESSAYS_FEED_URL: `${up}/essays.xml`,
    GOODREADS_PROFILE_URL: `${up}/goodreads-profile.html`,
    GOODREADS_UPDATES_URL: `${up}/goodreads-updates.html`,
    REFRESH_TOKEN: "test-token",
    RATE_LIMIT_PER_MINUTE: "100000",
  }
  const args = ["dev", "--local", "--port", String(port), "--persist-to", STATE, "--show-interactive-dev-session=false"]
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`)
  const child = spawn(WRANGLER, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } })
  let log = ""
  child.stdout.on("data", d => (log += d))
  child.stderr.on("data", d => (log += d))

  const base = `http://127.0.0.1:${port}`
  try {
    await waitFor(`${base}/v1`, 60_000)
  } catch (err) {
    child.kill()
    fixtures.close()
    throw new Error(`${err.message}\n${log}`)
  }

  return {
    base,
    log: () => log,
    async stop() {
      child.kill("SIGTERM")
      fixtures.close()
      await new Promise(r => child.once("exit", r))
      rmSync(STATE, { recursive: true, force: true })
    },
  }
}
