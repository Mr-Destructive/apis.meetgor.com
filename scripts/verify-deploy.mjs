// Run after `wrangler deploy`. Checks the docs bundle and a few routes on the
// live site. Wrangler has, more than once, finished a deploy that uploaded new
// assets while the large Scalar bundle stayed missing on Cloudflare; a second
// deploy with nothing new to upload fixed it. So: check, redeploy once, check
// again, and fail loudly if it is still broken.
import { execSync } from "node:child_process"

const BASE = process.env.VERIFY_BASE || "https://apis.meetgor.com"
const CHECKS = [
  ["/scalar-standalone.js", "javascript"],
  ["/docs", "text/html"],
  ["/v1", "application/json"],
  ["/v1/my/blogs?limit=1", "application/json"],
]

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function failures() {
  const bad = []
  for (const [path, type] of CHECKS) {
    try {
      const res = await fetch(BASE + path, { headers: { "cache-control": "no-cache" } })
      const ct = res.headers.get("content-type") || ""
      if (res.status !== 200 || !ct.includes(type)) bad.push(`${path}: ${res.status} ${ct}`)
      // The embedded Scalar bundle is ~3.7 MB; a placeholder is under 100 bytes.
      else if (path === "/scalar-standalone.js") {
        const text = await res.text()
        if (text.length < 100_000) bad.push(`${path}: only ${text.length} bytes, so the placeholder was deployed`)
        continue
      }
      await res.body?.cancel()
    } catch (err) {
      bad.push(`${path}: ${err.message}`)
    }
  }
  return bad
}

async function settle() {
  // Give the new version a few tries to reach the edge.
  let bad = []
  for (let i = 0; i < 4; i++) {
    bad = await failures()
    if (bad.length === 0) return bad
    await sleep(5000)
  }
  return bad
}

let bad = await settle()
if (bad.length) {
  console.log(`verify: ${bad.join("; ")}. Redeploying once.`)
  execSync("npx wrangler deploy", { stdio: "inherit" })
  bad = await settle()
}
if (bad.length) {
  console.error(`verify: still failing after a redeploy: ${bad.join("; ")}`)
  process.exit(1)
}
console.log(`verify: ${CHECKS.length} checks passed on ${BASE}`)
