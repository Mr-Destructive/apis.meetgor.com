import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync } from "fs"
import { resolve, dirname } from "path"
import { fileURLToPath } from "url"
import yaml from "js-yaml"

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, "..")
const SPECS_DIR = resolve(ROOT, "specs")
const OUT_DIR = resolve(ROOT, "assets")

const allSpecs = [
  { file: "root.yaml", tag: "Root" },
  { file: "my.yaml", tag: "My Profile", group: "My Profile" },
  { file: "newsletter.yaml", tag: "Newsletter", group: "My Profile" },
  { file: "games.yaml", tag: "Games", group: "Games" },
  { file: "tic-tac-toe.yaml", tag: "Tic Tac Toe", group: "Games" },
  { file: "chess.yaml", tag: "Chess", group: "Games" },
  { file: "rock-paper-scissors.yaml", tag: "Rock Paper Scissors", group: "Games" },
  { file: "handy-cricket.yaml", tag: "Handy Cricket", group: "Games" },
  { file: "virtual-fight.yaml", tag: "Virtual Fight", group: "Games" },
  { file: "quiz.yaml", tag: "Quiz", group: "Quiz" },
  { file: "llamaline.yaml", tag: null, group: "Llamaline API", tagsFromSpec: true },
  { file: "doclet.yaml", tag: "Doclet", group: "Doclet API" },
  { file: "flights.yaml", tag: "Flights", group: "Flight Observatory" },
  { file: "tokenomics.yaml", tag: null, group: "Tokenomics API", tagsFromSpec: true },
]

const tagGroups = [
  { name: "My Profile", tags: ["My Profile", "Newsletter"] },
  { name: "Games", tags: ["Games", "Tic Tac Toe", "Chess", "Rock Paper Scissors", "Handy Cricket", "Virtual Fight"] },
  { name: "Quiz", tags: ["Quiz"] },
  { name: "Llamaline API", tags: ["Providers", "Models", "Timeline"] },
  { name: "Doclet API", tags: ["Doclet"] },
  { name: "Flight Observatory", tags: ["Flights"] },
  { name: "Tokenomics API", tags: ["Pricing Providers", "Pricing Models", "Cost Estimation"] },
]

const perApiSpecs = [
  { file: "my.yaml", out: "my/docs/openapi.yaml" },
  { file: "newsletter.yaml", out: "my/newsletter/docs/openapi.yaml" },
  { file: "games.yaml", out: "games/docs/openapi.yaml" },
  { file: "tic-tac-toe.yaml", out: "games/tic-tac-toe/docs/openapi.yaml" },
  { file: "chess.yaml", out: "games/chess/docs/openapi.yaml" },
  { file: "rock-paper-scissors.yaml", out: "games/rock-paper-scissors/docs/openapi.yaml" },
  { file: "handy-cricket.yaml", out: "games/handy-cricket/docs/openapi.yaml" },
  { file: "virtual-fight.yaml", out: "games/virtual-fight/docs/openapi.yaml" },
  { file: "quiz.yaml", out: "quiz/docs/openapi.yaml" },
  { file: "llamaline.yaml", out: "llamaline/docs/openapi.yaml" },
  { file: "doclet.yaml", out: "doclet/docs/openapi.yaml" },
  { file: "flights.yaml", out: "flights/docs/openapi.yaml" },
  { file: "tokenomics.yaml", out: "tokenomics/docs/openapi.yaml" },
]

function resolveJsonPointer(obj, pointer) {
  const parts = pointer.replace(/^\//, "").split("/")
  let current = obj
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined
    const key = part.replace(/~1/g, "/").replace(/~0/g, "~")
    current = current[key]
  }
  return current
}

function derefNode(node, componentsObj, selfObj) {
  if (Array.isArray(node)) {
    return node.map(item => derefNode(item, componentsObj, selfObj))
  }
  if (node && typeof node === "object") {
    if (node.$ref && typeof node.$ref === "string") {
      const ref = node.$ref
      let resolved
      if (ref.startsWith("./components.yaml#")) {
        const pointer = ref.slice("./components.yaml#".length)
        resolved = resolveJsonPointer(componentsObj, pointer)
      } else if (ref.startsWith("#/") && selfObj) {
        resolved = resolveJsonPointer(selfObj, ref.slice(1))
      }
      if (resolved !== undefined) {
        const nextSelfObj = ref.startsWith("./components.yaml#") ? componentsObj : selfObj
        return derefNode(structuredClone(resolved), componentsObj, nextSelfObj)
      }
      if (ref.startsWith("./components.yaml#") || ref.startsWith("#/")) {
        console.warn(`  Warning: Could not resolve ${ref}`)
      }
      return node
    }
    const result = {}
    for (const key of Object.keys(node)) {
      result[key] = derefNode(node[key], componentsObj, selfObj)
    }
    return result
  }
  return node
}

function loadAndResolve(filename, componentsObj, skipDeref) {
  const filePath = resolve(SPECS_DIR, filename)
  const raw = readFileSync(filePath, "utf-8")
  const parsed = yaml.load(raw)
  if (skipDeref) return parsed
  return derefNode(parsed, componentsObj, parsed)
}

function writeYaml(obj, outPath) {
  mkdirSync(dirname(outPath), { recursive: true })
  const yamlStr = yaml.dump(obj, {
    indent: 2,
    lineWidth: -1,
    quotingType: '"',
    forceQuotes: false,
    noRefs: true,
  })
  writeFileSync(outPath, yamlStr)
}

// ─── v1 ──────────────────────────────────────────────────────────────────────
// specs/v1/*.yaml are per-group OpenAPI documents that share
// specs/v1/components.yaml. Refs are kept (not inlined): shared components are
// copied into each output, and group-local components are prefixed with the
// group name in the combined document so names like Provider do not collide.

const V1_DIR = resolve(SPECS_DIR, "v1")
// category must match the group's category in src/v1 (a contract test checks it).
const v1Groups = [
  { id: "my", file: "my.yaml", prefix: "My", category: "me" },
  { id: "games", file: "games.yaml", prefix: "Games", category: "play" },
  { id: "quiz", file: "quiz.yaml", prefix: "Quiz", category: "play" },
  { id: "llamaline", file: "llamaline.yaml", prefix: "Llamaline", category: "data" },
  { id: "doclet", file: "doclet.yaml", prefix: "Doclet", category: "tools" },
  { id: "flights", file: "flights.yaml", prefix: "Flights", category: "data" },
  { id: "tokenomics", file: "tokenomics.yaml", prefix: "Tokenomics", category: "data" },
  { id: "projects", file: "projects.yaml", prefix: "Projects", category: "projects" },
  { id: "daily-token", file: "daily-token.yaml", prefix: "DailyToken", category: "products" },
  { id: "myths-blog", file: "myths-blog.yaml", prefix: "MythsBlog", category: "blog" },
  { id: "tech-blog", file: "tech-blog.yaml", prefix: "TechBlog", category: "blog" },
  { id: "json-patch", file: "json-patch.yaml", prefix: "JsonPatch", category: "tools" },
]

// Docs group operations by category. Categories with no groups yet are left out.
const V1_CATEGORY_LABELS = { me: "About me", blog: "Blog", products: "Products", data: "Data", play: "Play", tools: "Tools", projects: "Projects" }
function v1TagGroups() {
  return Object.entries(V1_CATEGORY_LABELS)
    .map(([cat, name]) => ({ name, tags: v1Groups.filter(g => g.category === cat).map(g => g.prefix) }))
    .filter(g => g.tags.length)
}

const SHARED_REF = "./components.yaml#"

function mapRefs(node, fn) {
  if (Array.isArray(node)) return node.map(n => mapRefs(n, fn))
  if (node && typeof node === "object") {
    const out = {}
    for (const [k, v] of Object.entries(node)) out[k] = k === "$ref" && typeof v === "string" ? fn(v) : mapRefs(v, fn)
    return out
  }
  return node
}

function loadV1(file) {
  return yaml.load(readFileSync(resolve(V1_DIR, file), "utf-8"))
}

// Prefix a document's own components and rewrite refs to them. Refs to the
// shared components are left alone.
function namespace(doc, prefix) {
  const renamed = {}
  for (const [section, entries] of Object.entries(doc.components || {})) {
    renamed[section] = {}
    for (const [name, value] of Object.entries(entries)) renamed[section][prefix + name] = value
  }
  const rewrite = ref => {
    const m = ref.match(/^#\/components\/(\w+)\/(.+)$/)
    return m && doc.components?.[m[1]]?.[m[2]] ? `#/components/${m[1]}/${prefix}${m[2]}` : ref
  }
  // Security requirements name a scheme, so they must follow the scheme's new name.
  const schemes = Object.keys(doc.components?.securitySchemes || {})
  const renameRequirements = node => {
    if (Array.isArray(node)) return node.map(renameRequirements)
    if (node && typeof node === "object") {
      const out = {}
      for (const [k, v] of Object.entries(node)) {
        if (k === "security" && Array.isArray(v)) {
          out[k] = v.map(req => Object.fromEntries(Object.entries(req).map(([name, scopes]) => [schemes.includes(name) ? prefix + name : name, scopes])))
        } else out[k] = renameRequirements(v)
      }
      return out
    }
    return node
  }
  const base = renameRequirements(mapRefs({ ...doc, components: undefined }, rewrite))
  return { ...base, components: mapRefs(renamed, rewrite) }
}

function localizeShared(doc) {
  return mapRefs(doc, ref => (ref.startsWith(SHARED_REF) ? "#" + ref.slice(SHARED_REF.length) : ref))
}

function mergeComponents(target, source) {
  for (const [section, entries] of Object.entries(source || {})) {
    target[section] ??= {}
    for (const [name, value] of Object.entries(entries)) {
      if (target[section][name] && JSON.stringify(target[section][name]) !== JSON.stringify(value)) {
        throw new Error(`v1 spec: component ${section}/${name} defined twice`)
      }
      target[section][name] = value
    }
  }
}

// "/" first so the docs "try it" calls whichever host serves the docs.
const V1_SERVERS = [
  { url: "/", description: "This server" },
  { url: "https://apis.meetgor.com", description: "Production" },
  { url: "http://localhost:8787", description: "wrangler dev" },
]

const V1_DESCRIPTION = `Free, public APIs by Meet Gor. No sign-up and no API keys.

## Quick start

Try any GET endpoint in a browser or with curl:

    curl https://apis.meetgor.com/v1/projects/items

Start at https://apis.meetgor.com/v1 to see every group, grouped by what it is for.

## How responses look

- JSON, with snake_case field names.
- Dates are ISO 8601, such as 2026-12-20T09:30:00Z. Fields ending in \`_at\` are timestamps, and fields ending in \`_on\` are calendar dates.
- Lists are paged. Use \`limit\` (up to 100), and follow \`page.next_cursor\` for the next page.
- Errors are JSON with a \`detail\`, a \`next_step\`, and \`retryable\` (true when trying again later may work). The error types are listed at /problems.

## Good to know

- Most reads send an ETag. Send it back as If-None-Match and you get a quick 304 when nothing has changed.
- You can call the API from any website in the browser.
- Every response has an X-Request-Id. Include it if you report a problem.
- You can make 120 requests a minute. The RateLimit headers show how many you have left.

## Filtering with QUERY

Some lists take filters. Put them in the URL, or send them as a JSON body with the QUERY method, which is read-only and safe to repeat. QUERY is handy when the filters get long. Where a QUERY works, the response includes the equivalent GET URL in Content-Location.
`

function buildV1() {
  const shared = yaml.load(readFileSync(resolve(V1_DIR, "components.yaml"), "utf-8")).components
  const combined = {
    openapi: "3.2.0",
    info: { title: "apis.meetgor.com", version: "1", description: V1_DESCRIPTION, contact: { name: "Meet Gor", url: "https://meetgor.com" } },
    servers: V1_SERVERS,
    tags: [],
    paths: {},
    components: structuredClone(shared),
  }

  for (const group of [{ id: null, file: "root.yaml", prefix: "Root" }, ...v1Groups]) {
    const doc = localizeShared(loadV1(group.file))
    combined.tags.push(...(doc.tags || []))
    const spaced = namespace(doc, group.prefix)
    Object.assign(combined.paths, spaced.paths)
    mergeComponents(combined.components, spaced.components)

    if (group.id) {
      const single = {
        openapi: "3.2.0",
        info: { ...doc.info, description: `${doc.info.description || ""}\n\n${V1_DESCRIPTION}`.trim() },
        servers: V1_SERVERS,
        tags: doc.tags,
        paths: doc.paths,
        components: structuredClone(shared),
      }
      mergeComponents(single.components, doc.components)
      const out = resolve(OUT_DIR, "v1", group.id, "openapi.json")
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, JSON.stringify(single, null, 2))
      console.log(`  v1/${group.file} -> assets/v1/${group.id}/openapi.json`)
    }
  }

  combined["x-tagGroups"] = v1TagGroups()
  const out = resolve(OUT_DIR, "v1", "openapi.json")
  writeFileSync(out, JSON.stringify(combined, null, 2))
  console.log(`  v1 combined -> assets/v1/openapi.json (${Object.keys(combined.paths).length} paths)`)
}

function build() {
  console.log("Building self-contained OpenAPI specs...\n")

  const componentsRaw = readFileSync(resolve(SPECS_DIR, "components.yaml"), "utf-8")
  const componentsObj = yaml.load(componentsRaw)
  console.log(`  Loaded shared components\n`)

  rmSync(OUT_DIR, { recursive: true, force: true })
  mkdirSync(OUT_DIR, { recursive: true })

  // Copy Scalar standalone with QUERY method support (built from forked repo)
  // The official Scalar release (pinned in package.json). It reads OpenAPI 3.2 and QUERY.
  const scalarBundleSource = resolve(SPECS_DIR, "../node_modules/@scalar/api-reference/dist/browser/standalone.js")
  // Outside assets/: a static file there is served before the Worker runs, so a stale copy would win.
  const scalarBundleDest = resolve(SPECS_DIR, "../build/scalar-standalone.js")
  mkdirSync(dirname(scalarBundleDest), { recursive: true })
  if (existsSync(scalarBundleSource)) {
    copyFileSync(scalarBundleSource, scalarBundleDest)
    console.log(`  scalar-standalone.js -> build/scalar-standalone.js (from @scalar/api-reference)`)
  } else {
    // The bundle is embedded in the Worker, so the build must always produce the file.
    // Without the Scalar checkout (CI, fresh clones) a placeholder keeps the build working.
    writeFileSync(scalarBundleDest, "/* Scalar bundle not built: the API docs page will not render. */\n")
    console.warn(`  WARNING: scalar standalone bundle not found at ${scalarBundleSource}; wrote a placeholder`)
  }

  // Build combined spec for /docs (all APIs in one Scalar UI)
  const combined = {
    openapi: "3.2.0",
    info: {
      title: "apis.meetgor.com",
      version: "1.0.0",
      description: "Combined API documentation for all services.",
    },
    servers: [{ url: "https://apis.meetgor.com" }],
    paths: {},
    components: { schemas: {} },
    tags: allSpecs.flatMap(s => s.tag ? [{ name: s.tag }] : []),
    "x-tagGroups": tagGroups,
  }

  const allTagNames = new Set()

  for (const entry of allSpecs) {
    const { file, tag, tagsFromSpec } = entry
    const spec = loadAndResolve(file, componentsObj)
    for (const [path, methods] of Object.entries(spec.paths || {})) {
      if (!combined.paths[path]) combined.paths[path] = {}
      for (const [method, operation] of Object.entries(methods)) {
        if (tagsFromSpec) {
          const op = { ...operation }
          if (op.tags) {
            for (const t of op.tags) allTagNames.add(t)
          }
          combined.paths[path][method] = op
        } else {
          const op = { ...operation, tags: [tag] }
          combined.paths[path][method] = op
        }
      }
    }
    if (spec.components?.schemas) {
      Object.assign(combined.components.schemas, spec.components.schemas)
    }
  }

  // Add any tags from the preserved-tag specs that aren't already listed
  for (const name of allTagNames) {
    if (!combined.tags.find(t => t.name === name)) {
      combined.tags.push({ name })
    }
  }

  if (componentsObj?.schemas) {
    Object.assign(combined.components.schemas, componentsObj.schemas)
  }

  writeYaml(combined, resolve(OUT_DIR, "docs/openapi.yaml"))
  console.log(`  combined -> assets/docs/openapi.yaml`)

  // Write individual per-API specs (for /my/docs, /games/docs, etc.)
  for (const { file, out } of perApiSpecs) {
    const spec = loadAndResolve(file, componentsObj)
    writeYaml(spec, resolve(OUT_DIR, out))
    console.log(`  ${file} -> assets/${out}`)
  }

  buildV1()

  console.log(`\nDone.`)
  console.log(`Written ${1 + perApiSpecs.length} spec files to assets/`)
}

build()
